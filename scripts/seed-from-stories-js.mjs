#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import crypto from "node:crypto";
import { neon } from "@neondatabase/serverless";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");

function deterministicUuid(ns, key) {
  const hash = crypto.createHash("sha256").update(`${ns}:${key}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const h = hash.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

async function loadStoriesJs() {
  const source = await readFile(resolve(rootDir, "public/stories.js"), "utf8");
  const context = { window: {} };
  vm.createContext(context);
  vm.runInContext(
    `${source}\nthis.__EXPORT__ = { BOARD, BOARD_TEMPLATES, PROGRAM, CITIES: typeof CITIES !== "undefined" ? CITIES : {}, getStoryMeta, ytIdFromUrl };`,
    context
  );
  return context.__EXPORT__;
}

function buildPayload(data, ownerUserId, ownerEmail) {
  const boardSlug = "demo-school";
  const boardId = deterministicUuid("board", boardSlug);
  const { BOARD, PROGRAM, CITIES, getStoryMeta, ytIdFromUrl } = data;

  const roles = (BOARD.roles || []).map((r, idx) => ({
    id: deterministicUuid("role", `${boardSlug}:${r.id}`),
    board_id: boardId,
    slug: r.id,
    label: r.label,
    plural: r.plural || r.label,
    form_label: r.formLabel || null,
    icon: r.icon || "✦",
    tone: Number(r.tone || 0) % 4,
    sort_order: idx,
  }));

  const validRoleIds = new Set(roles.map((r) => r.slug));
  const fallbackRole = roles[0]?.slug || "educator";
  const stories = [];

  for (const key of Object.keys(PROGRAM || {})) {
    const place = PROGRAM[key];
    const isCity = key.startsWith("__");
    const cityMeta = isCity ? CITIES[key] || {} : {};
    const placeName = place.label || (isCity ? key.slice(2) : key);
    const list = place.stories || [];

    list.forEach((s, idx) => {
      const meta = getStoryMeta(key, idx);
      const yt = s.video ? ytIdFromUrl(s.video) : null;
      stories.push({
        id: deterministicUuid("story", `${boardSlug}:${key}:${idx}`),
        board_id: boardId,
        role_slug: validRoleIds.has(s.role) ? s.role : fallbackRole,
        status: "published",
        quote: String(s.q || "").slice(0, 240),
        teaser: s.text || null,
        full_story: s.full || null,
        byline: String(s.by || "Anonymous").slice(0, 120),
        place_name: String(placeName).slice(0, 120),
        country_name: isCity ? null : key,
        country_iso: place.iso || null,
        region: place.region || "Europe",
        lat: isCity && Number.isFinite(cityMeta.lat) ? cityMeta.lat : null,
        lng: isCity && Number.isFinite(cityMeta.lng) ? cityMeta.lng : null,
        external_img: s.img || null,
        photo_caption: s.cap || null,
        youtube_id: yt && /^[\w-]{11}$/.test(yt) ? yt : null,
        card_shape: meta.shape || "shape-notebook",
        card_tape: meta.tape || "t0",
        card_width: 240,
      });
    });
  }

  return {
    owner: { user_id: ownerUserId, email: ownerEmail },
    board: {
      id: boardId,
      slug: boardSlug,
      title: "Corkfolk Demo Board",
      tagline: BOARD.tagline || "stories, pinned where they happened",
      story_noun: BOARD.storyNoun || "story",
      template_key: BOARD.template || "school",
      visibility: "public",
      status: "active",
      story_count: stories.length,
      created_by: ownerUserId,
    },
    roles,
    stories,
    locations: Object.keys(PROGRAM || {}).length,
  };
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const data = await loadStoriesJs();
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const ownerUserId = process.env.SEED_OWNER_USER_ID?.trim() || "seed-owner-demo";
  const ownerEmail = process.env.SEED_OWNER_EMAIL?.trim() || "corkfolk@someshbhardwaj.dev";
  const payload = buildPayload(data, ownerUserId, ownerEmail);

  console.log(
    `Validated ${payload.board.slug}: ${payload.roles.length} roles, ${payload.locations} locations, ${payload.stories.length} stories.`
  );

  if (dryRun || !databaseUrl) {
    if (!dryRun && !databaseUrl) {
      console.log("Skipped Neon upsert: set DATABASE_URL (and optionally SEED_OWNER_USER_ID) to seed live DB.");
    }
    return;
  }

  const sql = neon(databaseUrl);
  await sql`
    INSERT INTO public.accounts (user_id, email, display_name, plan_tier)
    VALUES (${payload.owner.user_id}, ${payload.owner.email}, 'Demo Owner', 'pro')
    ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email
  `;

  await sql`
    INSERT INTO public.boards (id, slug, title, tagline, story_noun, template_key, visibility, status, story_count, created_by)
    VALUES (
      ${payload.board.id}::uuid, ${payload.board.slug}, ${payload.board.title}, ${payload.board.tagline},
      ${payload.board.story_noun}, ${payload.board.template_key}, ${payload.board.visibility}::public.board_visibility,
      ${payload.board.status}::public.board_status, ${payload.board.story_count}, ${payload.board.created_by}
    )
    ON CONFLICT (slug) DO UPDATE SET
      title = EXCLUDED.title,
      tagline = EXCLUDED.tagline,
      story_count = EXCLUDED.story_count
  `;

  await sql`
    INSERT INTO public.board_members (board_id, user_id, role)
    VALUES (${payload.board.id}::uuid, ${payload.owner.user_id}, 'owner')
    ON CONFLICT (board_id, user_id) DO NOTHING
  `;

  for (const r of payload.roles) {
    await sql`
      INSERT INTO public.board_roles (id, board_id, slug, label, plural, form_label, icon, tone, sort_order)
      VALUES (${r.id}::uuid, ${r.board_id}::uuid, ${r.slug}, ${r.label}, ${r.plural}, ${r.form_label}, ${r.icon}, ${r.tone}, ${r.sort_order})
      ON CONFLICT (board_id, slug) DO UPDATE SET label = EXCLUDED.label, plural = EXCLUDED.plural, tone = EXCLUDED.tone
    `;
  }

  for (const s of payload.stories) {
    await sql`
      INSERT INTO public.stories (
        id, board_id, role_slug, status, quote, teaser, full_story, byline, place_name,
        country_name, country_iso, region, lat, lng, external_img, photo_caption, youtube_id,
        card_shape, card_tape, card_width, created_by, published_at
      )
      VALUES (
        ${s.id}::uuid, ${s.board_id}::uuid, ${s.role_slug}, 'published', ${s.quote}, ${s.teaser}, ${s.full_story},
        ${s.byline}, ${s.place_name}, ${s.country_name}, ${s.country_iso}, ${s.region}, ${s.lat}, ${s.lng},
        ${s.external_img}, ${s.photo_caption}, ${s.youtube_id}, ${s.card_shape}, ${s.card_tape}, ${s.card_width},
        ${payload.owner.user_id}, now()
      )
      ON CONFLICT (id) DO NOTHING
    `;
  }

  console.log("Seeded demo-school into Neon Postgres.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
