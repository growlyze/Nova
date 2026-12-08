import { afterEach, describe, expect, it } from "vitest";
import { withTenant } from "@nova/db";
import { isDbAvailable } from "../../test/dbAvailable.js";
import { cleanupTestTenant, createTestTenant } from "../../test/testTenant.js";
import { createBlogPost, InvalidScheduleError, scheduleBlogPost, setBlogPostStatus } from "./blogService.js";
import { processAllDueScheduledBlogPosts } from "./blogScheduleProcessor.js";

const dbAvailable = await isDbAvailable();

describe.skipIf(!dbAvailable)("scheduled blog publishing", () => {
  let tenantId: string;

  afterEach(async () => {
    if (tenantId) await cleanupTestTenant(tenantId);
  });

  it("rejects scheduling a time in the past", async () => {
    tenantId = await createTestTenant();
    const post = await withTenant(tenantId, (db) =>
      createBlogPost(db, { tenantId, slug: "past-schedule", title: "Past", actorType: "USER", actorId: "test" }),
    );

    await withTenant(tenantId, (db) =>
      expect(
        scheduleBlogPost(db, {
          tenantId,
          postId: post.id,
          scheduledAt: new Date(Date.now() - 60_000),
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(InvalidScheduleError),
    );
  });

  it("rejects scheduling a post that's already published", async () => {
    tenantId = await createTestTenant();
    const post = await withTenant(tenantId, (db) =>
      createBlogPost(db, { tenantId, slug: "already-live", title: "Live", actorType: "USER", actorId: "test" }),
    );
    await withTenant(tenantId, (db) =>
      setBlogPostStatus(db, { tenantId, postId: post.id, status: "PUBLISHED", actorType: "USER", actorId: "test" }),
    );

    await withTenant(tenantId, (db) =>
      expect(
        scheduleBlogPost(db, {
          tenantId,
          postId: post.id,
          scheduledAt: new Date(Date.now() + 60_000),
          actorType: "USER",
          actorId: "test",
        }),
      ).rejects.toThrow(InvalidScheduleError),
    );
  });

  it("the poller does not publish a post before its scheduledAt has passed", async () => {
    tenantId = await createTestTenant();
    const post = await withTenant(tenantId, (db) =>
      createBlogPost(db, { tenantId, slug: "not-due-yet", title: "Not due", actorType: "USER", actorId: "test" }),
    );
    await withTenant(tenantId, (db) =>
      scheduleBlogPost(db, {
        tenantId,
        postId: post.id,
        scheduledAt: new Date(Date.now() + 3_600_000),
        actorType: "USER",
        actorId: "test",
      }),
    );

    await processAllDueScheduledBlogPosts();

    const current = await withTenant(tenantId, (db) => db.blogPost.findUniqueOrThrow({ where: { id: post.id } }));
    expect(current.status).toBe("DRAFT");
  });

  it("the poller publishes a post once scheduledAt has passed, stamping publishedAt to the scheduled time", async () => {
    tenantId = await createTestTenant();
    const post = await withTenant(tenantId, (db) =>
      createBlogPost(db, { tenantId, slug: "due-now", title: "Due now", actorType: "USER", actorId: "test" }),
    );
    // Schedule it validly in the future, then backdate scheduledAt into the
    // past directly (same pattern as workflowDelayProcessor's tests
    // backdating resumeAt) rather than waiting for real time to pass.
    await withTenant(tenantId, (db) =>
      scheduleBlogPost(db, {
        tenantId,
        postId: post.id,
        scheduledAt: new Date(Date.now() + 60_000),
        actorType: "USER",
        actorId: "test",
      }),
    );
    const intendedPublishTime = new Date(Date.now() - 5_000);
    await withTenant(tenantId, (db) => db.blogPost.update({ where: { id: post.id }, data: { scheduledAt: intendedPublishTime } }));

    await processAllDueScheduledBlogPosts();

    const current = await withTenant(tenantId, (db) => db.blogPost.findUniqueOrThrow({ where: { id: post.id } }));
    expect(current.status).toBe("PUBLISHED");
    expect(current.publishedAt?.getTime()).toBe(intendedPublishTime.getTime());
  });

  it("manually publishing or unpublishing clears a pending schedule", async () => {
    tenantId = await createTestTenant();
    const post = await withTenant(tenantId, (db) =>
      createBlogPost(db, { tenantId, slug: "manual-override", title: "Manual", actorType: "USER", actorId: "test" }),
    );
    await withTenant(tenantId, (db) =>
      scheduleBlogPost(db, {
        tenantId,
        postId: post.id,
        scheduledAt: new Date(Date.now() + 3_600_000),
        actorType: "USER",
        actorId: "test",
      }),
    );

    const published = await withTenant(tenantId, (db) =>
      setBlogPostStatus(db, { tenantId, postId: post.id, status: "PUBLISHED", actorType: "USER", actorId: "test" }),
    );
    expect(published.scheduledAt).toBeNull();
  });
});
