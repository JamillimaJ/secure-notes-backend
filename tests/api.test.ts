import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Note } from '../src/models/Note';
import { Post } from '../src/models/Post';
import { User } from '../src/models/User';
import { MAX_USERS_PER_INTEREST_GROUP } from '../src/modules/users/users.service';
import { clearTestDatabase, startTestDatabase, stopTestDatabase } from './setup';

const app = () => createApp();

async function createSeededAdmin(email = 'admin@test.com', password = 'Password123!') {
  const passwordHash = await bcrypt.hash(password, 4);
  const admin = await User.create({
    name: 'Test Admin',
    email,
    passwordHash,
    role: 'admin',
    interests: ['chess', 'reading'],
  });
  const loginRes = await request(app()).post('/api/auth/login').send({ email, password });
  return {
    admin,
    token: loginRes.body.data.token as string,
  };
}

async function registerUser(
  name: string,
  email: string,
  interests: string[] = ['chess'],
  password = 'Password123!'
) {
  const res = await request(app())
    .post('/api/auth/register')
    .send({ name, email, password, interests });
  return {
    user: res.body.data.user as { _id: string; name: string; email: string; role: string },
    token: res.body.data.token as string,
  };
}

describe('Secure Note-Taking API Integration Tests', () => {
  beforeAll(async () => {
    await startTestDatabase();
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  describe('Auth & Security Hardening', () => {
    it('registers a user, strips injected role, normalizes email, and logs in case-insensitively', async () => {
      const regRes = await request(app())
        .post('/api/auth/register')
        .send({
          name: 'Alice',
          email: '  ALICE@Example.COM ',
          password: 'Password123!',
          role: 'admin',
          interests: [' Chess ', 'READING', 'chess'],
        });

      expect(regRes.status).toBe(201);
      expect(regRes.body.data.user.role).toBe('user');
      expect(regRes.body.data.user.email).toBe('alice@example.com');
      expect(regRes.body.data.user.interests).toEqual(['chess', 'reading']);
      expect(regRes.body.data.user.passwordHash).toBeUndefined();

      // JWT payload contains only sub (userId), never stale role claims.
      const decoded = jwt.decode(regRes.body.data.token) as Record<string, unknown>;
      expect(decoded.sub).toBe(regRes.body.data.user._id);
      expect(decoded.role).toBeUndefined();

      // Login with mixed-case email and surrounding whitespace still matches unique lowercase index.
      const loginRes = await request(app())
        .post('/api/auth/login')
        .send({ email: '  AlIcE@example.com  ', password: 'Password123!' });

      expect(loginRes.status).toBe(200);
      expect(loginRes.body.data.token).toBeTruthy();

      // Duplicate email rejected with 409.
      const dupRes = await request(app())
        .post('/api/auth/register')
        .send({ name: 'Alice 2', email: 'alice@example.com', password: 'Password123!' });
      expect(dupRes.status).toBe(409);
    });

    it('rejects tokens signed with non-HS256 algorithm and strips role on PATCH /auth/me', async () => {
      const { user, token } = await registerUser('Bob', 'bob@test.com');

      const badAlgToken = jwt.sign({ sub: user._id }, process.env.JWT_SECRET!, {
        algorithm: 'HS512',
      });
      const rejectedRes = await request(app())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${badAlgToken}`);
      expect(rejectedRes.status).toBe(401);

      const updateRes = await request(app())
        .patch('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ name: 'Bob Updated', role: 'admin', interests: ['Coding'] });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.name).toBe('Bob Updated');
      expect(updateRes.body.data.role).toBe('user');
      expect(updateRes.body.data.interests).toEqual(['coding']);
    });

    it('revokes privileges immediately when an admin is demoted or deleted in DB', async () => {
      const { admin: admin1, token: admin1Token } = await createSeededAdmin('a1@test.com');
      const { admin: admin2, token: admin2Token } = await createSeededAdmin('a2@test.com');

      // Demote admin2 using admin1.
      const demoteRes = await request(app())
        .patch(`/api/users/${admin2._id}`)
        .set('Authorization', `Bearer ${admin1Token}`)
        .send({ role: 'user' });
      expect(demoteRes.status).toBe(200);

      // admin2's existing token must immediately fail admin-only routes.
      const blockedRes = await request(app())
        .get('/api/users')
        .set('Authorization', `Bearer ${admin2Token}`);
      expect(blockedRes.status).toBe(403);

      // Delete admin2; their existing token must now return 401 on any route.
      const deleteRes = await request(app())
        .delete(`/api/users/${admin2._id}`)
        .set('Authorization', `Bearer ${admin1Token}`);
      expect(deleteRes.status).toBe(204);

      const deletedMeRes = await request(app())
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${admin2Token}`);
      expect(deletedMeRes.status).toBe(401);
      expect(admin1._id).toBeTruthy();
    });
  });

  describe('Notes CRUD, Pagination & RBAC', () => {
    it('supports user CRUD + pagination and returns 404 to non-owners; admin is strictly view-only on others', async () => {
      const { token: adminToken } = await createSeededAdmin();
      const { token: aliceToken } = await registerUser('Alice', 'alice@test.com');
      const { token: bobToken } = await registerUser('Bob', 'bob@test.com');

      // Alice creates 3 notes.
      const noteIds: string[] = [];
      for (let i = 1; i <= 3; i += 1) {
        const res = await request(app())
          .post('/api/notes')
          .set('Authorization', `Bearer ${aliceToken}`)
          .send({ title: `Note ${i}`, content: `Body ${i}` });
        expect(res.status).toBe(201);
        noteIds.push(res.body.data._id);
      }

      // Paginated list (page 1, limit 2) returns newest first.
      const listRes = await request(app())
        .get('/api/notes?page=1&limit=2')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.data).toHaveLength(2);
      expect(listRes.body.data[0].title).toBe('Note 3');
      expect(listRes.body.meta).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });

      // Bob gets 404 (not 403) when trying to view, update, or delete Alice's note.
      const targetNoteId = noteIds[0];
      expect(
        (await request(app()).get(`/api/notes/${targetNoteId}`).set('Authorization', `Bearer ${bobToken}`)).status
      ).toBe(404);
      expect(
        (
          await request(app())
            .patch(`/api/notes/${targetNoteId}`)
            .set('Authorization', `Bearer ${bobToken}`)
            .send({ title: 'Hacked' })
        ).status
      ).toBe(404);
      expect(
        (await request(app()).delete(`/api/notes/${targetNoteId}`).set('Authorization', `Bearer ${bobToken}`)).status
      ).toBe(404);

      // Regular user cannot access /api/notes/all (and static route is never mistaken for /:id).
      const userAllNotes = await request(app())
        .get('/api/notes/all')
        .set('Authorization', `Bearer ${bobToken}`);
      expect(userAllNotes.status).toBe(403);

      // Admin CAN view everyone's notes via /api/notes/all and /api/notes/:id.
      const adminAllNotes = await request(app())
        .get('/api/notes/all?page=1&limit=10')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminAllNotes.status).toBe(200);
      expect(adminAllNotes.body.data).toHaveLength(3);
      expect(adminAllNotes.body.meta.total).toBe(3);

      const adminSingleNote = await request(app())
        .get(`/api/notes/${targetNoteId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminSingleNote.status).toBe(200);
      expect(adminSingleNote.body.data.title).toBe('Note 1');

      // Admin is strictly view-only on Alice's note (cannot edit or delete it).
      expect(
        (
          await request(app())
            .patch(`/api/notes/${targetNoteId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ title: 'Admin Edit' })
        ).status
      ).toBe(404);
      expect(
        (await request(app()).delete(`/api/notes/${targetNoteId}`).set('Authorization', `Bearer ${adminToken}`)).status
      ).toBe(404);

      // Alice CAN edit and delete her own note.
      const patchRes = await request(app())
        .patch(`/api/notes/${targetNoteId}`)
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ title: 'Note 1 Edited' });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.data.title).toBe('Note 1 Edited');

      const delRes = await request(app())
        .delete(`/api/notes/${targetNoteId}`)
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(delRes.status).toBe(204);
    });
  });

  describe('Admin User Management, Guards & Retry-Safe Cascade Delete', () => {
    it('prevents self-delete and last-admin demotion, and cascades notes + posts on user deletion', async () => {
      const { admin, token: adminToken } = await createSeededAdmin();
      const { user: alice, token: aliceToken } = await registerUser('Alice', 'alice@test.com');

      // Guard 1: Admin cannot delete self.
      const selfDel = await request(app())
        .delete(`/api/users/${admin._id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(selfDel.status).toBe(400);
      expect(selfDel.body.error.code).toBe('CANNOT_DELETE_SELF');

      // Guard 2: Cannot demote the last remaining admin.
      const lastDemote = await request(app())
        .patch(`/api/users/${admin._id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: 'user' });
      expect(lastDemote.status).toBe(400);
      expect(lastDemote.body.error.code).toBe('LAST_ADMIN_GUARD');

      // Alice creates a note and a post.
      await request(app())
        .post('/api/notes')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ title: 'Alice Private Note', content: 'Secret' });
      await request(app())
        .post('/api/posts')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ title: 'Alice Public Post', body: 'Hello world' });

      // Admin lists users with pagination.
      const listRes = await request(app())
        .get('/api/users?page=1&limit=10')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.meta.total).toBe(2);

      // Admin deletes Alice -> notes and posts cascade-deleted too.
      const delRes = await request(app())
        .delete(`/api/users/${alice._id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delRes.status).toBe(204);

      expect(await Note.countDocuments({ owner: alice._id })).toBe(0);
      expect(await Post.countDocuments({ author: alice._id })).toBe(0);
      expect(await User.findById(alice._id)).toBeNull();
    });
  });

  describe('Aggregation Scenario 1: Group Users by Interests', () => {
    it('groups users in one aggregate, hides emails/roles, supports filtering, and caps users via $firstN', async () => {
      const { token } = await registerUser('Alice', 'alice@test.com', ['chess', 'reading']);
      await registerUser('Bob', 'bob@test.com', ['chess', 'hiking']);
      await registerUser('Carol', 'carol@test.com', []);

      const res = await request(app())
        .get('/api/users/by-interests?page=1&limit=10')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(3);

      const chessGroup = res.body.data.find((g: { interest: string }) => g.interest === 'chess');
      expect(chessGroup.userCount).toBe(2);
      expect(chessGroup.users).toHaveLength(2);
      // Privacy check: only _id and name are returned.
      expect(chessGroup.users[0]).not.toHaveProperty('email');
      expect(chessGroup.users[0]).not.toHaveProperty('role');
      expect(chessGroup.users[0]).not.toHaveProperty('passwordHash');

      // Filtered query (?interest=hiking) returns only hiking group.
      const filteredRes = await request(app())
        .get('/api/users/by-interests?interest=HIKING')
        .set('Authorization', `Bearer ${token}`);
      expect(filteredRes.status).toBe(200);
      expect(filteredRes.body.data).toHaveLength(1);
      expect(filteredRes.body.data[0].interest).toBe('hiking');
      expect(filteredRes.body.data[0].userCount).toBe(1);

      // Verify $firstN caps returned users at MAX_USERS_PER_INTEREST_GROUP while preserving exact userCount.
      const passwordHash = await bcrypt.hash('Password123!', 4);
      const bulkUsers = Array.from({ length: MAX_USERS_PER_INTEREST_GROUP + 5 }, (_, i) => ({
        name: `Bulk ${i}`,
        email: `bulk-${i}@test.com`,
        passwordHash,
        role: 'user' as const,
        interests: ['popular-topic'],
      }));
      await User.insertMany(bulkUsers);

      const cappedRes = await request(app())
        .get('/api/users/by-interests?interest=popular-topic')
        .set('Authorization', `Bearer ${token}`);
      expect(cappedRes.status).toBe(200);
      expect(cappedRes.body.data[0].userCount).toBe(MAX_USERS_PER_INTEREST_GROUP + 5);
      expect(cappedRes.body.data[0].users).toHaveLength(MAX_USERS_PER_INTEREST_GROUP);
    });
  });

  describe('Aggregation Scenario 2: User Posts ($lookup) & Posts CRUD', () => {
    it('retrieves paginated user posts via single $lookup pipeline and enforces post delete rules', async () => {
      const { token: adminToken } = await createSeededAdmin();
      const { user: alice, token: aliceToken } = await registerUser('Alice', 'alice@test.com');
      const { user: bob, token: bobToken } = await registerUser('Bob', 'bob@test.com');

      const postIds: string[] = [];
      for (let i = 1; i <= 5; i += 1) {
        const res = await request(app())
          .post('/api/posts')
          .set('Authorization', `Bearer ${aliceToken}`)
          .send({ title: `Post ${i}`, body: `Body ${i}` });
        expect(res.status).toBe(201);
        postIds.push(res.body.data._id);
      }

      // Bob can view Alice's posts (posts are visible to everyone).
      const page1 = await request(app())
        .get(`/api/users/${alice._id}/posts?page=1&limit=2`)
        .set('Authorization', `Bearer ${bobToken}`);

      expect(page1.status).toBe(200);
      expect(page1.body.data.user.name).toBe('Alice');
      expect(page1.body.data.user.email).toBeUndefined();
      expect(page1.body.data.posts).toHaveLength(2);
      expect(page1.body.data.posts[0].title).toBe('Post 5');
      expect(page1.body.data.posts[1].title).toBe('Post 4');
      expect(page1.body.meta).toEqual({ page: 1, limit: 2, total: 5, totalPages: 3 });

      // User with zero posts returns empty posts array + total 0.
      const bobPosts = await request(app())
        .get(`/api/users/${bob._id}/posts`)
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(bobPosts.status).toBe(200);
      expect(bobPosts.body.data.posts).toEqual([]);
      expect(bobPosts.body.meta.total).toBe(0);

      // Nonexistent user returns 404.
      const missingUser = await request(app())
        .get('/api/users/507f1f77bcf86cd799439011/posts')
        .set('Authorization', `Bearer ${bobToken}`);
      expect(missingUser.status).toBe(404);

      // Single post read works for any authenticated user.
      const singlePost = await request(app())
        .get(`/api/posts/${postIds[0]}`)
        .set('Authorization', `Bearer ${bobToken}`);
      expect(singlePost.status).toBe(200);
      expect(singlePost.body.data.title).toBe('Post 1');

      // Non-author regular user gets 403 when trying to delete Alice's post.
      const bobDel = await request(app())
        .delete(`/api/posts/${postIds[0]}`)
        .set('Authorization', `Bearer ${bobToken}`);
      expect(bobDel.status).toBe(403);

      // Admin can moderate/delete Alice's post.
      const adminDel = await request(app())
        .delete(`/api/posts/${postIds[0]}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(adminDel.status).toBe(204);
    });

    it('supports any-word prefix name search autocomplete without leaking email/role and stays in sync on rename', async () => {
      const { user: alice, token: aliceToken } = await registerUser('Alice Rahman', 'alice@test.com');
      await registerUser('Bob Karim', 'bob@test.com');

      // Matches last-name prefix case-insensitively.
      const lastNameRes = await request(app())
        .get('/api/users/search?q=RAH')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(lastNameRes.status).toBe(200);
      expect(lastNameRes.body.data).toEqual([{ _id: alice._id, name: 'Alice Rahman' }]);
      expect(lastNameRes.body.data[0]).not.toHaveProperty('email');
      expect(lastNameRes.body.data[0]).not.toHaveProperty('role');
      expect(lastNameRes.body.data[0]).not.toHaveProperty('nameTokens');

      // Matches multi-word prefix in any order.
      const multiWordRes = await request(app())
        .get('/api/users/search?q=rah+ali')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(multiWordRes.status).toBe(200);
      expect(multiWordRes.body.data).toHaveLength(1);
      expect(multiWordRes.body.data[0]._id).toBe(alice._id);

      // Escapes regex metacharacters safely.
      const regexSafeRes = await request(app())
        .get('/api/users/search?q=.*')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(regexSafeRes.status).toBe(200);
      expect(regexSafeRes.body.data).toEqual([]);

      // Renaming via PATCH /auth/me refreshes nameTokens.
      await request(app())
        .patch('/api/auth/me')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ name: 'Alice Chowdhury' });

      const oldTokenRes = await request(app())
        .get('/api/users/search?q=rah')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(oldTokenRes.body.data).toEqual([]);

      const newTokenRes = await request(app())
        .get('/api/users/search?q=chow')
        .set('Authorization', `Bearer ${aliceToken}`);
      expect(newTokenRes.body.data).toEqual([{ _id: alice._id, name: 'Alice Chowdhury' }]);
    });

    it('lists all posts across users via GET /api/posts sorted by updatedAt descending without leaking author emails', async () => {
      const { token: aliceToken } = await registerUser('Alice', 'alice@test.com');
      const { token: bobToken } = await registerUser('Bob', 'bob@test.com');

      await request(app())
        .post('/api/posts')
        .set('Authorization', `Bearer ${aliceToken}`)
        .send({ title: 'First Post', body: 'Older post' });

      // Ensure distinct updatedAt timestamps.
      await new Promise((resolve) => setTimeout(resolve, 20));

      await request(app())
        .post('/api/posts')
        .set('Authorization', `Bearer ${bobToken}`)
        .send({ title: 'Latest Post', body: 'Newest post' });

      const res = await request(app())
        .get('/api/posts?page=1&limit=10')
        .set('Authorization', `Bearer ${aliceToken}`);

      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(2);
      expect(res.body.data[0].title).toBe('Latest Post');
      expect(res.body.data[0].author.name).toBe('Bob');
      expect(res.body.data[0].author.email).toBeUndefined();
      expect(res.body.data[1].title).toBe('First Post');
      expect(res.body.data[1].author.name).toBe('Alice');
    });
  });
});
