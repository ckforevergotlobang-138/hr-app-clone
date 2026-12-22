import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const configured = Boolean(url && key);
export const db = createClient(url || 'http://localhost', key || 'missing');

type Result = { data: any; error: { message: string } | null };

/** Awaits a Supabase call and throws its error, so callers only handle data. */
export async function get<T = any>(query: PromiseLike<Result>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data as T;
}

export const rpc = <T = any>(name: string, args: Record<string, unknown> = {}) => get<T>(db.rpc(name, args));

const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'];

export async function uploadDocument(companyId: string, employeeId: string, file: File): Promise<string> {
  if (!FILE_TYPES.includes(file.type)) throw new Error('Use a photo (JPG, PNG, WebP, HEIC) or a PDF');
  if (file.size > 10 * 1024 * 1024) throw new Error('The file is over 10 MB');
  const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  const path = `${companyId}/${employeeId}/${crypto.randomUUID()}.${ext}`;
  await get(db.storage.from('documents').upload(path, file, { contentType: file.type }));
  return path;
}

export async function openDocument(path: string) {
  // Open the tab first: browsers block pop-ups that come after a wait.
  const tab = window.open('', '_blank');
  try {
    const { signedUrl } = await get<{ signedUrl: string }>(db.storage.from('documents').createSignedUrl(path, 60));
    if (tab) { tab.opener = null; tab.location.href = signedUrl; }
  } catch (e) {
    tab?.close();
    throw e;
  }
}
