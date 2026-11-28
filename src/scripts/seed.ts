import bcrypt from 'bcrypt';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { getEnv } from '../config/env';
import { Note } from '../models/Note';
import { Post } from '../models/Post';
import { User } from '../models/User';

async function seed(): Promise<void> {
  const env = getEnv();
  await connectDatabase(env.MONGODB_URI);
  await Promise.all([User.init(), Note.init(), Post.init()]);

  const isFresh = process.argv.includes('--fresh');
  if (isFresh) {
    await Promise.all([Note.deleteMany({}), Post.deleteMany({}), User.deleteMany({})]);
    console.log('Cleared existing users, notes, and posts.');
  }

  const adminPasswordHash = await bcrypt.hash('AdminPass123!', env.BCRYPT_ROUNDS);
  const userPasswordHash = await bcrypt.hash('Password123!', env.BCRYPT_ROUNDS);

  const demoUsers = [
    {
      name: 'Admin User',
      email: 'admin@example.com',
      passwordHash: adminPasswordHash,
      role: 'admin' as const,
      interests: ['chess', 'reading', 'architecture'],
    },
    {
      name: 'Alice Rahman',
      email: 'alice@example.com',
      passwordHash: userPasswordHash,
      role: 'user' as const,
      interests: ['chess', 'coding', 'reading'],
    },
    {
      name: 'Bob Karim',
      email: 'bob@example.com',
      passwordHash: userPasswordHash,
      role: 'user' as const,
      interests: ['chess', 'hiking'],
    },
    {
      name: 'Carol Hasan',
      email: 'carol@example.com',
      passwordHash: userPasswordHash,
      role: 'user' as const,
      interests: ['reading', 'coding'],
    },
    {
      name: 'Dave Roy',
      email: 'dave@example.com',
      passwordHash: userPasswordHash,
      role: 'user' as const,
      interests: [],
    },
  ];

  const createdUsers = [];
  for (const data of demoUsers) {
    let existing = await User.findOne({ email: data.email });
    if (!existing) {
      existing = await User.create(data);
    }
    createdUsers.push(existing);
  }

  const [admin, alice, bob, carol] = createdUsers;

  const existingNotesCount = await Note.estimatedDocumentCount();
  if (existingNotesCount === 0) {
    await Note.insertMany([
      { title: 'Admin Checklist', content: 'Review MongoDB explain plans before release.', owner: admin._id },
      { title: 'Alice Note 1', content: 'Study ESR compound index rule.', owner: alice._id },
      { title: 'Alice Note 2', content: 'Practice MongoDB $lookup sub-pipelines.', owner: alice._id },
      { title: 'Alice Note 3', content: 'Verify JWT HS256 pinning.', owner: alice._id },
      { title: 'Bob Note 1', content: 'Pack gear for weekend trail.', owner: bob._id },
      { title: 'Carol Note 1', content: 'Finish reading Designing Data-Intensive Applications.', owner: carol._id },
    ]);
  }

  const existingPostsCount = await Post.estimatedDocumentCount();
  if (existingPostsCount === 0) {
    await Post.insertMany([
      {
        title: 'Why Minimal Indexes Matter',
        body: 'Every extra index slows down writes and increases RAM pressure.',
        author: admin._id,
      },
      {
        title: 'MongoDB $lookup Pagination Tip',
        body: 'Two focused $lookup stages let $sort and $limit stop early on compound indexes.',
        author: alice._id,
      },
      {
        title: 'Chess Opening Notes',
        body: 'Always fight for central squares early.',
        author: alice._id,
      },
      {
        title: 'My Favorite Hiking Trails',
        body: 'Early morning starts beat the midday heat.',
        author: bob._id,
      },
    ]);
  }

  console.log('Seed completed successfully.');
  console.log('Demo Admin : admin@example.com / AdminPass123!');
  console.log('Demo User  : alice@example.com / Password123!');
  await disconnectDatabase();
}

seed().catch(async (err) => {
  console.error('Seed failed:', err);
  await disconnectDatabase();
  process.exit(1);
});
