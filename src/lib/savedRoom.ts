// Remembers which room each project works in, so a normal start rejoins it and
// a teammate never needs a new code. Only leaving the room forgets it.
export type SavedRoom = { code: string; endpoint: string };

const key = "vibelobby.rooms";
const codePattern = /^VIBE-[A-Z0-9]{6}$/;
const relayPattern = /^(wss:\/\/[a-z0-9.-]+|ws:\/\/(localhost|127\.0\.0\.1))(:[0-9]+)?$/i;

export function validRoom(code: unknown, endpoint: unknown): boolean {
  return typeof code === "string" && codePattern.test(code) &&
    typeof endpoint === "string" && relayPattern.test(endpoint);
}

/** Windows folders match whatever their slashes or case; other systems are case sensitive. */
function projectKey(root: string) {
  const path = root.trim().replace(/(?<=.)[\\/]+$/, "");
  return /^([a-z]:|\\\\)/i.test(path) ? path.replace(/\\/g, "/").toLowerCase() : path;
}

function read(): Record<string, SavedRoom> {
  try {
    const data = JSON.parse(localStorage.getItem(key) || "{}");
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function write(rooms: Record<string, SavedRoom>) {
  try {
    localStorage.setItem(key, JSON.stringify(rooms));
  } catch {
    /* Without storage the room only lasts for this session. */
  }
}

export function loadRoom(root: string): SavedRoom | null {
  const rooms = read();
  const saved = Object.hasOwn(rooms, projectKey(root)) ? rooms[projectKey(root)] : null;
  return saved && validRoom(saved.code, saved.endpoint)
    ? { code: saved.code, endpoint: saved.endpoint }
    : null;
}

export function saveRoom(root: string, code: string, endpoint: string) {
  if (!validRoom(code, endpoint)) return;
  write({ ...read(), [projectKey(root)]: { code, endpoint } });
}

export function forgetRoom(root: string) {
  const rooms = read();
  delete rooms[projectKey(root)];
  write(rooms);
}
