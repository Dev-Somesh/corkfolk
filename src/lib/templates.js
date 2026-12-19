/**
 * Group board template presets and role lookup helpers.
 * Reads window.BOARD_TEMPLATES (or global BOARD_TEMPLATES from stories.js) when loaded,
 * with a built-in fallback for standalone pages such as create.html.
 */

const DEFAULT_TEMPLATES = {
  school: {
    label: "School (demo)",
    tagline: "voices pinned from classrooms around the world",
    storyNoun: "classroom story",
    roles: [
      {
        id: "educator",
        label: "Educator",
        plural: "Educators",
        formLabel: "Educator / Teacher",
        icon: "📖",
        tone: 0,
      },
      {
        id: "student",
        label: "Student",
        plural: "Students",
        icon: "🧑",
        tone: 1,
      },
    ],
  },
  community: {
    label: "Community / Club",
    tagline: "stories from the people who make our community",
    storyNoun: "story",
    roles: [
      {
        id: "member",
        label: "Member",
        plural: "Members",
        icon: "🙂",
        tone: 0,
      },
      {
        id: "volunteer",
        label: "Volunteer",
        plural: "Volunteers",
        icon: "🤝",
        tone: 1,
      },
      {
        id: "neighbour",
        label: "Neighbour",
        plural: "Neighbours",
        icon: "🏡",
        tone: 2,
      },
    ],
  },
  team: {
    label: "Team / Company",
    tagline: "moments from our team, wherever we work",
    storyNoun: "team story",
    roles: [
      {
        id: "colleague",
        label: "Colleague",
        plural: "Colleagues",
        icon: "💼",
        tone: 0,
      },
      {
        id: "customer",
        label: "Customer",
        plural: "Customers",
        icon: "⭐",
        tone: 1,
      },
      {
        id: "partner",
        label: "Partner",
        plural: "Partners",
        icon: "🤝",
        tone: 2,
      },
    ],
  },
  family: {
    label: "Family / Friends",
    tagline: "our family's stories, pinned where they happened",
    storyNoun: "family story",
    roles: [
      { id: "elder", label: "Elder", plural: "Elders", icon: "👵", tone: 0 },
      {
        id: "parent",
        label: "Parent",
        plural: "Parents",
        icon: "🧑",
        tone: 1,
      },
      { id: "kid", label: "Kid", plural: "Kids", icon: "🧒", tone: 2 },
    ],
  },
  event: {
    label: "Event / Festival",
    tagline: "memories from everyone who was there",
    storyNoun: "memory",
    roles: [
      { id: "guest", label: "Guest", plural: "Guests", icon: "🎟️", tone: 0 },
      {
        id: "speaker",
        label: "Speaker",
        plural: "Speakers",
        icon: "🎤",
        tone: 1,
      },
      {
        id: "organiser",
        label: "Organiser",
        plural: "Organisers",
        icon: "📋",
        tone: 2,
      },
    ],
  },
};

/** Return the available board templates map. */
export function getTemplates() {
  if (
    typeof window !== "undefined" &&
    window.BOARD_TEMPLATES &&
    typeof window.BOARD_TEMPLATES === "object"
  ) {
    return window.BOARD_TEMPLATES;
  }
  if (
    typeof BOARD_TEMPLATES !== "undefined" &&
    BOARD_TEMPLATES &&
    typeof BOARD_TEMPLATES === "object"
  ) {
    return BOARD_TEMPLATES;
  }
  return DEFAULT_TEMPLATES;
}

/** Return a shallow-cloned array of role definitions for the given template key. */
export function getTemplateRoles(key) {
  if (!key) return [];
  const templates = getTemplates();
  const tpl = templates[key];
  if (!tpl || !Array.isArray(tpl.roles)) return [];
  return tpl.roles.map((r) => ({ ...r }));
}

/** Find the template key whose role list includes the given roleId (or null). */
export function findTemplateForRole(roleId) {
  if (!roleId) return null;
  const templates = getTemplates();
  for (const [key, tpl] of Object.entries(templates)) {
    if (
      tpl &&
      Array.isArray(tpl.roles) &&
      tpl.roles.some((r) => r.id === roleId || r.slug === roleId)
    ) {
      return key;
    }
  }
  return null;
}
