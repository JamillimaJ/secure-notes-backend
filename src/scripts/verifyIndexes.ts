import bcrypt from 'bcrypt';
import { Document, Types } from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { Note } from '../models/Note';
import { Post } from '../models/Post';
import { User } from '../models/User';
import {
  buildUserPostsPipeline,
  buildUserSearchFilter,
  buildUsersByInterestsPipeline,
} from '../modules/users/users.service';

export interface PlanStagesSummary {
  stages: string[];
  indexNames: string[];
  hasCollScan: boolean;
  hasBlockingSort: boolean;
}

export function inspectWinningPlan(planNode: unknown): PlanStagesSummary {
  const stages: string[] = [];
  const indexNames: string[] = [];

  function walk(node: unknown): void {
    if (!node || typeof node !== 'object') {
      return;
    }

    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item);
      }
      return;
    }

    const record = node as Record<string, unknown>;
    if (typeof record.stage === 'string') {
      stages.push(record.stage);
    }
    if (typeof record.indexName === 'string') {
      indexNames.push(record.indexName);
    }

    for (const key of [
      'winningPlan',
      'queryPlan',
      'executionStages',
      'inputStage',
      'inputStages',
      'shards',
      '$cursor',
      'queryPlanner',
      'executionStats',
      'stages',
    ]) {
      if (key in record) {
        walk(record[key]);
      }
    }
  }

  walk(planNode);

  return {
    stages,
    indexNames: [...new Set(indexNames)],
    hasCollScan: stages.includes('COLLSCAN'),
    hasBlockingSort: stages.includes('SORT'),
  };
}

export interface LookupStageStats {
  as: string;
  indexesUsed: string[];
  totalDocsExamined: number;
  totalKeysExamined: number;
}

export function extractLookupStats(explainDoc: Record<string, unknown>): LookupStageStats[] {
  const stages = explainDoc.stages;
  if (!Array.isArray(stages)) {
    return [];
  }

  const results: LookupStageStats[] = [];
  for (const stage of stages) {
    if (stage && typeof stage === 'object' && '$lookup' in stage) {
      const s = stage as Record<string, unknown>;
      const lookupSpec = (s.$lookup ?? {}) as Record<string, unknown>;
      results.push({
        as: String(lookupSpec.as ?? ''),
        indexesUsed: Array.isArray(s.indexesUsed) ? (s.indexesUsed as string[]) : [],
        totalDocsExamined: Number(s.totalDocsExamined ?? -1),
        totalKeysExamined: Number(s.totalKeysExamined ?? -1),
      });
    }
  }
  return results;
}

async function runAudit(): Promise<void> {
  const useMemory = process.argv.includes('--memory');
  let memoryServer: { getUri(): string; stop(): Promise<boolean> } | null = null;

  try {
    let uri = process.env.MONGODB_URI;
    if (useMemory || !uri) {
      const { MongoMemoryServer } = await import('mongodb-memory-server');
      memoryServer = await MongoMemoryServer.create({
        binary: { version: '7.0.14' },
      });
      uri = memoryServer.getUri();
      console.log('Running index audit against mongodb-memory-server 7.0.14...');
    }

    await connectDatabase(uri);
    await Promise.all([User.init(), Note.init(), Post.init()]);

    // Seed sample docs if running against an empty DB so explain executionStats are meaningful.
    let sampleUser = await User.findOne({ email: 'audit-user@example.com' });
    if (!sampleUser) {
      const hash = await bcrypt.hash('AuditPass123!', 4);
      sampleUser = await User.create({
        name: 'Audit User',
        email: 'audit-user@example.com',
        passwordHash: hash,
        role: 'user',
        interests: ['chess', 'reading'],
      });

      await User.insertMany(
        Array.from({ length: 10 }, (_, idx) => ({
          name: `Other User ${idx}`,
          email: `audit-other-${idx}@example.com`,
          passwordHash: hash,
          role: 'user',
          interests: idx % 2 === 0 ? ['hiking'] : ['coding'],
        }))
      );

      await Note.insertMany(
        Array.from({ length: 12 }, (_, idx) => ({
          title: `Audit Note ${idx}`,
          content: `Content ${idx}`,
          owner: sampleUser!._id,
        }))
      );

      await Post.insertMany(
        Array.from({ length: 15 }, (_, idx) => ({
          title: `Audit Post ${idx}`,
          body: `Body ${idx}`,
          author: sampleUser!._id,
        }))
      );
    }

    const userIndexes = await User.collection.indexes();
    const noteIndexes = await Note.collection.indexes();
    const postIndexes = await Post.collection.indexes();

    const customIndexes = [
      ...userIndexes.filter((i) => i.name !== '_id_').map((i) => `users.${i.name}`),
      ...noteIndexes.filter((i) => i.name !== '_id_').map((i) => `notes.${i.name}`),
      ...postIndexes.filter((i) => i.name !== '_id_').map((i) => `posts.${i.name}`),
    ];

    console.log('\nCustom indexes found:', customIndexes);
    if (customIndexes.length !== 6) {
      throw new Error(`Expected exactly 6 custom indexes, found ${customIndexes.length}`);
    }

    const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

    // 1. Login lookup by email
    const loginExplain = await User.findOne({ email: sampleUser.email }).explain('executionStats');
    const loginPlan = inspectWinningPlan(loginExplain);
    checks.push({
      name: 'Login lookup (users.email)',
      ok: !loginPlan.hasCollScan && loginPlan.indexNames.includes('email_1'),
      detail: `indexes=${loginPlan.indexNames.join(',')}, stages=${loginPlan.stages.join('->')}`,
    });

    // 2. Single user read by _id
    const userByIdExplain = await User.findById(sampleUser._id).explain('executionStats');
    const userByIdPlan = inspectWinningPlan(userByIdExplain);
    checks.push({
      name: 'User profile read (users._id)',
      ok: !userByIdPlan.hasCollScan,
      detail: `stages=${userByIdPlan.stages.join('->')}`,
    });

    // 3. Admin paginated user list sorted by _id: -1
    const adminUsersExplain = await User.find({})
      .sort({ _id: -1 })
      .skip(0)
      .limit(5)
      .explain('executionStats');
    const adminUsersPlan = inspectWinningPlan(adminUsersExplain);
    checks.push({
      name: 'Admin list users (sort _id:-1)',
      ok:
        !adminUsersPlan.hasCollScan &&
        !adminUsersPlan.hasBlockingSort &&
        adminUsersPlan.indexNames.includes('_id_'),
      detail: `indexes=${adminUsersPlan.indexNames.join(',')}, stages=${adminUsersPlan.stages.join('->')}`,
    });

    // 4. User paginated notes list
    const userNotesExplain = await Note.find({ owner: sampleUser._id })
      .sort({ _id: -1 })
      .skip(0)
      .limit(5)
      .explain('executionStats');
    const userNotesPlan = inspectWinningPlan(userNotesExplain);
    checks.push({
      name: 'User list notes (owner + _id:-1)',
      ok:
        !userNotesPlan.hasCollScan &&
        !userNotesPlan.hasBlockingSort &&
        userNotesPlan.indexNames.includes('owner_1__id_-1'),
      detail: `indexes=${userNotesPlan.indexNames.join(',')}, stages=${userNotesPlan.stages.join('->')}`,
    });

    // 5. User notes filtered count (exact pipeline MongoDB runs for countDocuments({ owner }))
    const userNotesCountExplain = await Note.collection
      .aggregate([{ $match: { owner: sampleUser._id } }, { $count: 'total' }])
      .explain('executionStats');
    const userNotesCountPlan = inspectWinningPlan(userNotesCountExplain);
    checks.push({
      name: 'User notes count (owner prefix)',
      ok:
        !userNotesCountPlan.hasCollScan &&
        userNotesCountPlan.indexNames.includes('owner_1__id_-1'),
      detail: `indexes=${userNotesCountPlan.indexNames.join(',')}, stages=${userNotesCountPlan.stages.join('->')}`,
    });

    // 6. Admin paginated all notes list
    const adminNotesExplain = await Note.find({})
      .sort({ _id: -1 })
      .skip(0)
      .limit(5)
      .explain('executionStats');
    const adminNotesPlan = inspectWinningPlan(adminNotesExplain);
    checks.push({
      name: 'Admin list all notes (sort _id:-1)',
      ok:
        !adminNotesPlan.hasCollScan &&
        !adminNotesPlan.hasBlockingSort &&
        adminNotesPlan.indexNames.includes('_id_'),
      detail: `indexes=${adminNotesPlan.indexNames.join(',')}, stages=${adminNotesPlan.stages.join('->')}`,
    });

    // 7. Name autocomplete search (any-word prefix via multikey nameTokens_1)
    const searchExplain = await User.find(buildUserSearchFilter('audit'), { _id: 1, name: 1 })
      .limit(8)
      .explain('executionStats');
    const searchPlan = inspectWinningPlan(searchExplain);
    checks.push({
      name: 'User name autocomplete (users.nameTokens)',
      ok:
        !searchPlan.hasCollScan &&
        !searchPlan.hasBlockingSort &&
        searchPlan.indexNames.includes('nameTokens_1'),
      detail: `indexes=${searchPlan.indexNames.join(',')}, stages=${searchPlan.stages.join('->')}`,
    });

    // 8. Global all posts feed sorted by Last Updated (updatedAt: -1)
    const allPostsExplain = await Post.find({})
      .sort({ updatedAt: -1 })
      .skip(0)
      .limit(5)
      .explain('executionStats');
    const allPostsPlan = inspectWinningPlan(allPostsExplain);
    checks.push({
      name: 'All posts feed (sort updatedAt:-1)',
      ok:
        !allPostsPlan.hasCollScan &&
        !allPostsPlan.hasBlockingSort &&
        allPostsPlan.indexNames.includes('updatedAt_-1'),
      detail: `indexes=${allPostsPlan.indexNames.join(',')}, stages=${allPostsPlan.stages.join('->')}`,
    });

    // 9. Scenario 1 filtered by interest
    const s1Explain = await User.collection
      .aggregate(buildUsersByInterestsPipeline(0, 10, 'chess'))
      .explain('executionStats');
    const s1Plan = inspectWinningPlan(s1Explain);
    checks.push({
      name: 'Scenario 1 filtered (?interest=chess)',
      ok: !s1Plan.hasCollScan && s1Plan.indexNames.includes('interests_1'),
      detail: `indexes=${s1Plan.indexNames.join(',')}, stages=${s1Plan.stages.join('->')}`,
    });

    // 8. Scenario 2 $lookup user posts with early stop
    const pageLimit = 2;
    const s2Explain = (await User.collection
      .aggregate(buildUserPostsPipeline((sampleUser._id as Types.ObjectId).toString(), 0, pageLimit))
      .explain('executionStats')) as Record<string, unknown>;
    const s2OuterPlan = inspectWinningPlan(s2Explain);
    const lookupStats = extractLookupStats(s2Explain);
    const postsLookup = lookupStats.find((l) => l.as === 'posts');
    const countLookup = lookupStats.find((l) => l.as === 'postsMeta');

    checks.push({
      name: 'Scenario 2 outer $match (users._id)',
      ok: !s2OuterPlan.hasCollScan,
      detail: `stages=${s2OuterPlan.stages.join('->')}`,
    });

    checks.push({
      name: 'Scenario 2 $lookup posts early-stop',
      ok:
        Boolean(postsLookup) &&
        postsLookup!.indexesUsed.includes('author_1__id_-1') &&
        postsLookup!.totalDocsExamined <= pageLimit,
      detail: `indexesUsed=${postsLookup?.indexesUsed.join(',')}, docsExamined=${postsLookup?.totalDocsExamined} (limit=${pageLimit})`,
    });

    checks.push({
      name: 'Scenario 2 $lookup postsMeta count',
      ok: Boolean(countLookup) && countLookup!.indexesUsed.includes('author_1__id_-1'),
      detail: `indexesUsed=${countLookup?.indexesUsed.join(',')}, docsExamined=${countLookup?.totalDocsExamined}`,
    });

    console.log('\n=== Index & Explain Audit Results ===');
    let failed = 0;
    for (const check of checks) {
      const badge = check.ok ? 'PASS' : 'FAIL';
      if (!check.ok) failed += 1;
      console.log(`[${badge}] ${check.name} -> ${check.detail}`);
    }

    if (failed > 0) {
      throw new Error(`${failed} index audit check(s) failed`);
    }

    console.log('\nAll 6 custom indexes and execution plans verified cleanly.');
  } finally {
    await disconnectDatabase();
    if (memoryServer) {
      await memoryServer.stop();
    }
  }
}

if (require.main === module) {
  runAudit().catch((err) => {
    console.error('Index audit failed:', err);
    process.exit(1);
  });
}

export type _UnusedDocImport = Document;
