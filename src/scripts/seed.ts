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
      interests: ['chess', 'reading', 'photography'],
    },
    {
      name: 'Alice Rahman',
      email: 'alice@example.com',
      passwordHash: userPasswordHash,
      role: 'user' as const,
      interests: ['chess', 'cooking', 'reading'],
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
      interests: ['reading', 'cooking'],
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
      {
        title: 'Weekly Planning',
        content: 'Confirm Friday team lunch spot and prepare monthly budget summary.',
        owner: admin._id,
      },
      {
        title: 'Grocery List',
        content: 'Olive oil, fresh basil, cherry tomatoes, sourdough bread, and dark roast beans.',
        owner: alice._id,
      },
      {
        title: 'Books to Read Next',
        content: 'Project Hail Mary, The Overstory, and Atomic Habits.',
        owner: alice._id,
      },
      {
        title: 'Chess Club Schedule',
        content: 'Rapid tournament starts Saturday at 10 AM at the downtown library.',
        owner: alice._id,
      },
      {
        title: 'Weekend Trail Packing',
        content: 'Rain shell, headlamp, trail snacks, first-aid kit, and two liters of water.',
        owner: bob._id,
      },
      {
        title: 'Sourdough Starter Notes',
        content: 'Feed at 1:2:2 ratio at 8 AM; dough peaks in about five hours at room temperature.',
        owner: carol._id,
      },
    ]);
  }

  const existingPostsCount = await Post.estimatedDocumentCount();
  if (existingPostsCount === 0) {
    await Post.insertMany([
      {
        title: 'Golden Hour Street Photography Tips',
        body: 'Arrive thirty minutes before sunset and look for long shadows across brick alleys.',
        author: admin._id,
      },
      {
        title: 'Quick Weeknight Roasted Garlic Pasta',
        body: 'Roast a whole bulb of garlic with olive oil for 35 minutes, then toss with pasta water and parmesan.',
        author: alice._id,
      },
      {
        title: 'Favorite Chess Openings for Club Players',
        body: 'Focus on developing minor pieces quickly and fighting for the center before launching flank attacks.',
        author: alice._id,
      },
      {
        title: 'Best Early-Morning Ridge Hikes',
        body: 'Starting before sunrise gives you quiet switchbacks and clear valley views before the midday haze.',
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
