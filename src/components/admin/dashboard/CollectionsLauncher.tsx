import Link from "next/link";
import { COLORS, styles } from "./styles";

/**
 * "Collections & settings" launcher.
 *
 * Generated from the running Payload config (`collections` + `globals`) so
 * EVERY operator collection and global stays reachable from the dashboard even
 * though the custom view replaces Payload's default collection-card grid. The
 * list is derived from config, not hard-coded, so a future collection/global
 * shows up here automatically. Labels use `labels.plural` / `label`; items are
 * grouped by `admin.group` in config order.
 */

type LabelLike = string | Record<string, string> | null | undefined;

type GroupLike = string | Record<string, string> | null | undefined;

export type LauncherCollection = {
  slug: string;
  labels?: { plural?: LabelLike; singular?: LabelLike } | null;
  admin?: { group?: GroupLike; hidden?: boolean | null } | null;
};

export type LauncherGlobal = {
  slug: string;
  label?: LabelLike;
  admin?: { group?: GroupLike; hidden?: boolean | null } | null;
};

export type LauncherConfig = {
  routes?: { admin?: string | null } | null;
  collections?: readonly LauncherCollection[] | null;
  globals?: readonly LauncherGlobal[] | null;
};

export type LauncherItem = {
  key: string;
  kind: "collection" | "global";
  slug: string;
  label: string;
  href: string;
};

export type LauncherGroup = {
  label: string;
  items: LauncherItem[];
};

const DEFAULT_GROUP = "Other";

function resolveText(value: LabelLike, fallback: string): string {
  if (typeof value === "string" && value.trim() !== "") return value;
  if (value && typeof value === "object") {
    const preferred = value.en;
    if (typeof preferred === "string" && preferred.trim() !== "") {
      return preferred;
    }
    const first = Object.values(value).find(
      (entry) => typeof entry === "string" && entry.trim() !== ""
    );
    if (first) return first;
  }
  return fallback;
}

function humanizeSlug(slug: string): string {
  const words = slug.replace(/[-_]+/g, " ").trim();
  if (words === "") return slug;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Normalized admin base path from `config.routes.admin` (default `/admin`). */
export function adminRouteOf(
  config: LauncherConfig | null | undefined
): string {
  const raw = config?.routes?.admin;
  const trimmed = typeof raw === "string" ? raw.replace(/\/+$/, "") : "";
  if (trimmed === "") return "/admin";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/** All launcher groups in config order, every collection and global included. */
export function buildLauncherGroups(
  config: LauncherConfig | null | undefined
): LauncherGroup[] {
  const base = adminRouteOf(config);
  const groups: LauncherGroup[] = [];
  const byLabel = new Map<string, LauncherGroup>();

  function add(groupLabel: string, item: LauncherItem): void {
    const label = groupLabel.trim() === "" ? DEFAULT_GROUP : groupLabel;
    const existing = byLabel.get(label);
    if (existing) {
      existing.items.push(item);
      return;
    }
    const group: LauncherGroup = { label, items: [item] };
    byLabel.set(label, group);
    groups.push(group);
  }

  for (const collection of config?.collections ?? []) {
    const fallback = humanizeSlug(collection.slug);
    const label = resolveText(
      collection.labels?.plural ?? collection.labels?.singular,
      fallback
    );
    add(resolveText(collection.admin?.group, DEFAULT_GROUP), {
      key: `collection:${collection.slug}`,
      kind: "collection",
      slug: collection.slug,
      label,
      href: `${base}/collections/${collection.slug}`,
    });
  }

  for (const global of config?.globals ?? []) {
    const fallback = humanizeSlug(global.slug);
    add(resolveText(global.admin?.group, DEFAULT_GROUP), {
      key: `global:${global.slug}`,
      kind: "global",
      slug: global.slug,
      label: resolveText(global.label, fallback),
      href: `${base}/globals/${global.slug}`,
    });
  }

  return groups;
}

type CollectionsLauncherProps = {
  config: LauncherConfig | null | undefined;
};

export function CollectionsLauncher({ config }: CollectionsLauncherProps) {
  const groups = buildLauncherGroups(config);
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);

  return (
    <section
      aria-labelledby="collections-launcher-title"
      style={styles.card}
      data-section="collections-launcher"
    >
      <div style={styles.sectionHeader}>
        <h2 id="collections-launcher-title" style={styles.sectionTitle}>
          Collections &amp; settings
        </h2>
        <span style={styles.sectionMeta}>
          {total} admin {total === 1 ? "area" : "areas"} — every collection and
          settings global.
        </span>
      </div>

      {total === 0 ? (
        <p style={styles.placeholder}>No collections or globals available.</p>
      ) : (
        groups.map((group) => (
          <div
            key={group.label}
            data-group={group.label}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}
          >
            <h3
              style={{
                margin: 0,
                fontSize: "12px",
                fontWeight: 600,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: COLORS.muted,
              }}
            >
              {group.label}
            </h3>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
                gap: "8px",
              }}
            >
              {group.items.map((item) => (
                <Link
                  key={item.key}
                  href={item.href}
                  data-kind={item.kind}
                  data-slug={item.slug}
                  style={styles.button}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </div>
        ))
      )}
    </section>
  );
}
