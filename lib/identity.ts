// Anonymous identity for the MVP: a uuid + display name stored in
// localStorage. No auth, no PII. Migrating to Supabase Auth later
// is a matter of replacing this lookup with a Supabase user id.

const ID_KEY = 'op:user_id';
const NAME_KEY = 'op:display_name';

function uuid(): string {
  // crypto.randomUUID is available in modern browsers and Node 19+.
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  // Fallback (shouldn't hit in practice).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getUserId(): string {
  if (typeof window === 'undefined') return '';
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = uuid();
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

export function getDisplayName(): string {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem(NAME_KEY) ?? 'Anonymous';
}

export function setDisplayName(name: string): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(NAME_KEY, name);
}
