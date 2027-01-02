import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildPosterTasks,
  buildSocialDiscoveryTasks,
  canonicalizeHtml,
  classifyChange,
  fingerprintContent,
} from "../scripts/monitor-sources.mjs";

test("Redwood queues Instagram, reels, active posts and box office even with no website changes", () => {
  const monitor = JSON.parse(readFileSync(new URL("../data/monitoring-sources.json", import.meta.url)));
  const post = "https://www.instagram.com/redwoodtheater/p/example/";
  const tickets = "https://redwoodrangersdrama.ludus.com/index.php";
  const tasks = buildSocialDiscoveryTasks(monitor, "2027-01-02", [
    { organizationId: "redwood-high", sourceUrl: post, detailsUrl: tickets },
    { organizationId: "other", sourceUrl: post + "other" },
  ]).filter(task => task.organizationId === "redwood-high");
  const ig = tasks.find(task => task.platform === "instagram");
  for (const url of ["https://www.instagram.com/redwoodtheater/", post, tickets]) assert.ok(ig.reviewUrls.includes(url));
  assert.ok(!ig.reviewUrls.includes(post + "other"));
  assert.ok(ig.searchQueries.some(query => query.includes("/reel/") && query.includes("redwoodtheater")));
  assert.ok(tasks.some(task => task.handle === "@redwood.rangerdrama"));
  assert.ok(tasks.every(task => task.discoveryMode === "account-review"));
});

test("every organization queues profiles, missing platforms, and ticket links without a changed feed", () => {
  const monitor = JSON.parse(readFileSync(new URL("../data/monitoring-sources.json", import.meta.url)));
  const tasks = buildSocialDiscoveryTasks(monitor, "2027-01-02", [
    { theater: "College of the Sequoias Theatre", detailsUrl: "https://example.org/tickets" },
  ]);
  for (const source of monitor.sources) {
    const group = tasks.filter(task => task.organizationId === source.id);
    const urls = group.flatMap(task => task.reviewUrls);
    for (const account of source.officialSocialAccounts ?? []) assert.ok(urls.includes(account.url));
    for (const url of source.officialUrls) assert.ok(urls.includes(url), url);
    for (const platform of ["instagram", "facebook"]) {
      assert.ok(group.some(task => task.platform === platform ||
        task.searchQueries.some(q => q.includes("site:" + platform + ".com"))), source.id);
    }
  }
  assert.ok(tasks.some(t => t.organizationId === "cos" && t.reviewUrls.includes("https://example.org/tickets")));
});

test("retry posters for all uncovered shows and auditions on every check", () => {
  const shows = [{id:"a",status:"auditions"}, {id:"b",status:"soon"}, {id:"c",image:"/posters/c.jpg"}];
  assert.deepEqual(buildPosterTasks(shows).map(s => s.id), ["a","b"]);
  shows[1].instagramPoster = "example";
  assert.deepEqual(buildPosterTasks(shows).map(s => s.id), ["a"]);
});

test("official social accounts create mandatory daily discovery tasks", () => {
  const tasks = buildSocialDiscoveryTasks(
    {
      sources: [
        {
          id: "ice-house",
          name: "Ice House Theatre / Visalia Players",
          officialSocialAccounts: [
            {
              platform: "facebook",
              handle: "@visaliaplayers",
              url: "https://www.facebook.com/visaliaplayers/",
            },
          ],
          socialDiscoveryTerms: ["audition", "casting"],
        },
      ],
    },
    "2026-08-29T10:00:00.000Z",
  );

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].organizationId, "ice-house");
  assert.equal(tasks[0].accountUrl, "https://www.facebook.com/visaliaplayers/");
  assert.match(tasks[0].searchQueries[0], /facebook\.com\/visaliaplayers/);
  assert.match(tasks[0].searchQueries[0], /audition/);
});

test("organizations without mapped accounts still create social account discovery tasks", () => {
  const tasks = buildSocialDiscoveryTasks(
    {
      sources: [
        {
          id: "unmapped-theater",
          name: "Unmapped Theater",
          officialUrls: ["https://example.com/events"],
        },
      ],
    },
    "2026-08-29T10:00:00.000Z",
  );

  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].discoveryMode, "account-discovery");
  assert.equal(tasks[0].accountUrl, null);
  assert.match(tasks[0].searchQueries[0], /site:facebook\.com OR site:instagram\.com/);
});

test("HTML fingerprints ignore scripts and formatting noise", () => {
  const first = `
    <html><head><title>Season</title><script>window.build = 1</script></head>
    <body><main><h1>Our Shows</h1><p>August 14 at 7:00 PM</p></main></body></html>`;
  const second = `<html><head><title>Season</title><script>window.build = 999</script></head>
    <body><main> <h1>Our Shows</h1> <p>August 14 at 7:00 PM</p> </main></body></html>`;

  assert.deepEqual(canonicalizeHtml(first), canonicalizeHtml(second));
  assert.equal(
    fingerprintContent(first, "text/html").contentHash,
    fingerprintContent(second, "text/html").contentHash,
  );
});

test("structured event changes are material", () => {
  const html = (date) => `<script type="application/ld+json">${JSON.stringify({
    "@type": "TheaterEvent",
    name: "Example Show",
    startDate: date,
  })}</script>`;

  assert.notEqual(
    fingerprintContent(html("2026-08-14T19:00:00-07:00"), "text/html").contentHash,
    fingerprintContent(html("2026-08-15T19:00:00-07:00"), "text/html").contentHash,
  );
});

test("change classification suppresses steady-state AI work", () => {
  const ok = { status: "ok", finalUrl: "https://example.com/shows", contentHash: "one" };
  const transientFailure = { status: "failed", error: "request timed out", consecutiveFailures: 1 };
  const confirmedFailure = { status: "failed", error: "HTTP 403", consecutiveFailures: 2 };

  assert.deepEqual(classifyChange(undefined, ok), { type: "baseline", requiresReview: false });
  assert.deepEqual(classifyChange(ok, ok), { type: "unchanged", requiresReview: false });
  assert.deepEqual(classifyChange(ok, transientFailure), {
    type: "transient_failure",
    requiresReview: false,
  });
  assert.deepEqual(classifyChange(transientFailure, confirmedFailure), {
    type: "source_failed",
    requiresReview: true,
  });
  assert.deepEqual(classifyChange(confirmedFailure, { ...confirmedFailure, consecutiveFailures: 3 }), {
    type: "persistent_failure",
    requiresReview: false,
  });
  assert.deepEqual(classifyChange(ok, { ...ok, contentHash: "two" }), {
    type: "content_changed",
    requiresReview: true,
  });
  assert.deepEqual(classifyChange(transientFailure, ok), {
    type: "transient_failure_recovered",
    requiresReview: false,
  });
  assert.deepEqual(classifyChange(confirmedFailure, ok), {
    type: "source_recovered",
    requiresReview: true,
  });
});
