// Keep recent levels for restarts. Each game owns a separate cache.
export function createLevelCache(limit) {
  const levels = new Map();
  return {
    get(key) {
      const level = levels.get(key);
      if (level) {
        levels.delete(key);
        levels.set(key, level);
      }
      return level;
    },
    set(key, level) {
      levels.delete(key);
      levels.set(key, level);
      if (levels.size > limit) levels.delete(levels.keys().next().value);
    },
  };
}
