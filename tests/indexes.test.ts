import bcrypt from 'bcrypt';
import { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Note } from '../src/models/Note';
import { Post } from '../src/models/Post';
import { User } from '../src/models/User';
import {
  buildUserPostsPipeline,
  buildUserSearchFilter,
  buildUsersByInterestsPipeline,
} from '../src/modules/users/users.service';
import { extractLookupStats, inspectWinningPlan } from '../src/scripts/verifyIndexes';
import { clearTestDatabase, startTestDatabase, stopTestDatabase } from './setup';

describe('MongoDB Minimal Indexing & Explain Plan Audit', () => {
  let targetUserId: Types.ObjectId;
  const targetEmail = 'indexed-user@test.com';

  beforeAll(async () => {
    await startTestDatabase();
    await clearTestDatabase();
    await Promise.all([User.init(), Note.init(), Post.init()]);

    const hash = await bcrypt.hash('Password123!', 4);
    const targetUser = await User.create({
      name: 'Target User',
      email: targetEmail,
      passwordHash: hash,
      role: 'user',
      interests: ['chess', 'reading'],
    });
    targetUserId = targetUser._id as Types.ObjectId;

    await User.insertMany(
      Array.from({ length: 15 }, (_, idx) => ({
        name: `Peer ${idx}`,
        email: `peer-${idx}@test.com`,
        passwordHash: hash,
        role: 'user',
        interests: idx % 2 === 0 ? ['hiking'] : ['coding'],
      }))
    );

    await Note.insertMany(
      Array.from({ length: 12 }, (_, idx) => ({
        title: `Note ${idx}`,
        content: `Body ${idx}`,
        owner: targetUserId,
      }))
    );

    await Post.insertMany(
      Array.from({ length: 15 }, (_, idx) => ({
        title: `Post ${idx}`,
        body: `Body ${idx}`,
        author: targetUserId,
      }))
    );
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  it('defines exactly 6 custom indexes across all collections via schema.index()', async () => {
    const [userIdx, noteIdx, postIdx] = await Promise.all([
      User.collection.indexes(),
      Note.collection.indexes(),
      Post.collection.indexes(),
    ]);

    const userCustom = userIdx.filter((i) => i.name !== '_id_').map((i) => i.name).sort();
    const noteCustom = noteIdx.filter((i) => i.name !== '_id_').map((i) => i.name).sort();
    const postCustom = postIdx.filter((i) => i.name !== '_id_').map((i) => i.name).sort();

    expect(userCustom).toEqual(['email_1', 'interests_1', 'nameTokens_1']);
    expect(noteCustom).toEqual(['owner_1__id_-1']);
    expect(postCustom).toEqual(['author_1__id_-1', 'updatedAt_-1']);
    expect(userCustom.length + noteCustom.length + postCustom.length).toBe(6);
  });

  it('uses updatedAt_-1 index for GET /api/posts global feed with zero COLLSCAN and zero blocking SORT', async () => {
    const explain = await Post.find({})
      .sort({ updatedAt: -1 })
      .skip(0)
      .limit(5)
      .explain('executionStats');
    const summary = inspectWinningPlan(explain);
    expect(summary.hasCollScan).toBe(false);
    expect(summary.hasBlockingSort).toBe(false);
    expect(summary.indexNames).toContain('updatedAt_-1');
  });

  it('uses multikey nameTokens_1 index for any-word name autocomplete with zero COLLSCAN and zero SORT', async () => {
    const explain = await User.find(buildUserSearchFilter('tar'), { _id: 1, name: 1 })
      .limit(8)
      .explain('executionStats');
    const summary = inspectWinningPlan(explain);
    expect(summary.hasCollScan).toBe(false);
    expect(summary.hasBlockingSort).toBe(false);
    expect(summary.indexNames).toContain('nameTokens_1');
  });

  it('uses unique email_1 index for login lookup with zero COLLSCAN', async () => {
    const explain = await User.findOne({ email: targetEmail }).explain('executionStats');
    const summary = inspectWinningPlan(explain);
    expect(summary.hasCollScan).toBe(false);
    expect(summary.indexNames).toContain('email_1');
  });

  it('uses built-in _id_ index for single reads and admin global paginated lists with zero blocking SORT', async () => {
    const userRead = inspectWinningPlan(await User.findById(targetUserId).explain('executionStats'));
    expect(userRead.hasCollScan).toBe(false);

    const adminUsers = inspectWinningPlan(
      await User.find({}).sort({ _id: -1 }).skip(0).limit(5).explain('executionStats')
    );
    expect(adminUsers.hasCollScan).toBe(false);
    expect(adminUsers.hasBlockingSort).toBe(false);
    expect(adminUsers.indexNames).toContain('_id_');

    const adminNotes = inspectWinningPlan(
      await Note.find({}).sort({ _id: -1 }).skip(0).limit(5).explain('executionStats')
    );
    expect(adminNotes.hasCollScan).toBe(false);
    expect(adminNotes.hasBlockingSort).toBe(false);
    expect(adminNotes.indexNames).toContain('_id_');
  });

  it('uses ESR compound index owner_1__id_-1 for user notes pagination and filtered count', async () => {
    const listExplain = inspectWinningPlan(
      await Note.find({ owner: targetUserId })
        .sort({ _id: -1 })
        .skip(0)
        .limit(5)
        .explain('executionStats')
    );
    expect(listExplain.hasCollScan).toBe(false);
    expect(listExplain.hasBlockingSort).toBe(false);
    expect(listExplain.indexNames).toContain('owner_1__id_-1');

    const countExplain = inspectWinningPlan(
      await Note.collection
        .aggregate([{ $match: { owner: targetUserId } }, { $count: 'total' }])
        .explain('executionStats')
    );
    expect(countExplain.hasCollScan).toBe(false);
    expect(countExplain.indexNames).toContain('owner_1__id_-1');
  });

  it('uses multikey interests_1 index for Scenario 1 interest-filtered aggregation', async () => {
    const explain = await User.collection
      .aggregate(buildUsersByInterestsPipeline(0, 10, 'chess'))
      .explain('executionStats');
    const summary = inspectWinningPlan(explain);
    expect(summary.hasCollScan).toBe(false);
    expect(summary.indexNames).toContain('interests_1');
  });

  it('uses _id_ and author_1__id_-1 with early-stop pagination in Scenario 2 $lookup', async () => {
    const pageLimit = 2;
    const explain = (await User.collection
      .aggregate(buildUserPostsPipeline(targetUserId.toString(), 0, pageLimit))
      .explain('executionStats')) as Record<string, unknown>;

    const outer = inspectWinningPlan(explain);
    expect(outer.hasCollScan).toBe(false);

    const lookups = extractLookupStats(explain);
    const postsLookup = lookups.find((l) => l.as === 'posts');
    const metaLookup = lookups.find((l) => l.as === 'postsMeta');

    expect(postsLookup).toBeDefined();
    expect(postsLookup!.indexesUsed).toContain('author_1__id_-1');
    // Author has 15 posts, but early-stop $sort + $limit should examine only <= pageLimit docs.
    expect(postsLookup!.totalDocsExamined).toBeLessThanOrEqual(pageLimit);

    expect(metaLookup).toBeDefined();
    expect(metaLookup!.indexesUsed).toContain('author_1__id_-1');
  });
});
