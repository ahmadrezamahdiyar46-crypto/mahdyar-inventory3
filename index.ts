import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const DEPARTMENTS = ['مدیریت', 'تبلیغات', 'رسانه', 'برق', 'تدارکات', 'صوت'];
const service = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const publicClient = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

async function requireAdmin(req: Request) {
  const header = req.headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) throw new Error('برای این عملیات باید با حساب مدیریت وارد شوی.');
  const { data: authData, error: authError } = await service.auth.getUser(token);
  if (authError || !authData.user) throw new Error('نشست کاربری معتبر نیست. دوباره وارد شو.');
  const { data: profile, error: profileError } = await service.from('profiles')
    .select('department,role').eq('user_id', authData.user.id).maybeSingle();
  if (profileError || !profile || profile.department !== 'مدیریت' || profile.role !== 'admin') {
    throw new Error('فقط مدیر کل اجازه مدیریت حساب‌ها را دارد.');
  }
  return authData.user;
}

async function login(username: string, password: string) {
  if (!username || !password) throw new Error('نام کاربری و رمز عبور را وارد کن.');
  const { data: profile, error: profileError } = await service.from('profiles')
    .select('user_id,username,department').eq('username', username).maybeSingle();
  if (profileError || !profile) throw new Error('نام کاربری یا رمز عبور صحیح نیست.');
  const { data: userData, error: userError } = await service.auth.admin.getUserById(profile.user_id);
  if (userError || !userData.user?.email) throw new Error('حساب کاربری پیدا نشد یا غیرفعال است.');
  const { data, error } = await publicClient.auth.signInWithPassword({ email: userData.user.email, password });
  if (error || !data.session) throw new Error('نام کاربری یا رمز عبور صحیح نیست.');
  return { session: data.session, user: { id: data.user.id, username: profile.username, department: profile.department } };
}

async function listUsers() {
  const profileRows: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await service.from('profiles').select('user_id,username,department,role,created_at').order('department').range(offset, offset + 999);
    if (error) throw error;
    profileRows.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  const authUsers: any[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    authUsers.push(...(data.users || []));
    if ((data.users || []).length < 1000) break;
  }
  const authMap = new Map(authUsers.map((u: any) => [u.id, u]));
  return (profileRows || []).map((p: any) => {
    const u: any = authMap.get(p.user_id);
    return {
      user_id: p.user_id,
      username: p.username || p.department,
      department: p.department,
      role: p.role,
      email: u?.email || '',
      is_active: !u?.banned_until || new Date(u.banned_until).getTime() < Date.now(),
      created_at: p.created_at,
    };
  });
}

async function createUser(body: any) {
  const username = String(body.username || '').trim();
  const department = String(body.department || '').trim();
  const password = String(body.password || '');
  if (!username || username.length > 60) throw new Error('نام کاربری معتبر وارد کن (حداکثر ۶۰ نویسه).');
  if (!DEPARTMENTS.includes(department) || department === 'مدیریت') throw new Error('بخش انتخاب‌شده معتبر نیست.');
  if (password.length < 6) throw new Error('رمز عبور باید حداقل ۶ نویسه باشد.');
  const { data: existing } = await service.from('profiles').select('user_id').ilike('username', username).maybeSingle();
  if (existing) throw new Error('این نام کاربری قبلاً ثبت شده است.');
  const internalEmail = `account-${crypto.randomUUID()}@users.mahdyar.app`;
  const { data: created, error: createError } = await service.auth.admin.createUser({
    email: internalEmail,
    password,
    email_confirm: true,
    user_metadata: { username, department },
  });
  if (createError || !created.user) throw createError || new Error('ساخت حساب ناموفق بود.');
  const { error: profileError } = await service.from('profiles').insert({
    user_id: created.user.id, username, department, role: 'member'
  });
  if (profileError) {
    await service.auth.admin.deleteUser(created.user.id);
    throw profileError;
  }
  return { user_id: created.user.id, username, department };
}

async function updateUser(body: any, adminId: string) {
  const userId = String(body.user_id || '');
  const username = String(body.username || '').trim();
  const department = String(body.department || '').trim();
  if (!userId || !username || username.length > 60) throw new Error('اطلاعات حساب کامل نیست.');
  if (userId === adminId) throw new Error('برای جلوگیری از قفل‌شدن سامانه، ویرایش حساب مدیر اصلی از این بخش مجاز نیست.');
  if (!DEPARTMENTS.includes(department) || department === 'مدیریت') throw new Error('بخش انتخاب‌شده معتبر نیست.');
  const { data: existing } = await service.from('profiles').select('user_id').ilike('username', username).neq('user_id', userId).maybeSingle();
  if (existing) throw new Error('این نام کاربری قبلاً ثبت شده است.');
  const patch: Record<string, unknown> = { username, department };
  const { error: profileError } = await service.from('profiles').update(patch).eq('user_id', userId);
  if (profileError) throw profileError;
  if (body.password) {
    const password = String(body.password);
    if (password.length < 6) throw new Error('رمز عبور باید حداقل ۶ نویسه باشد.');
    const { error } = await service.auth.admin.updateUserById(userId, { password });
    if (error) throw error;
  }
  return { user_id: userId, username, department };
}

async function setActive(body: any, adminId: string) {
  const userId = String(body.user_id || '');
  if (!userId || userId === adminId) throw new Error('تغییر وضعیت حساب مدیر اصلی مجاز نیست.');
  const { data: profile } = await service.from('profiles').select('role').eq('user_id', userId).maybeSingle();
  if (!profile || profile.role === 'admin') throw new Error('این حساب را نمی‌توان از این قسمت غیرفعال کرد.');
  const duration = body.is_active ? 'none' : '876000h';
  const { error } = await service.auth.admin.updateUserById(userId, { ban_duration: duration });
  if (error) throw error;
  return { user_id: userId, is_active: !!body.is_active };
}

async function deleteUser(body: any, adminId: string) {
  const userId = String(body.user_id || '');
  if (!userId || userId === adminId) throw new Error('حذف حساب مدیر اصلی مجاز نیست.');
  const { data: profile } = await service.from('profiles').select('role').eq('user_id', userId).maybeSingle();
  if (!profile || profile.role === 'admin') throw new Error('حذف این حساب مجاز نیست.');
  const { error } = await service.auth.admin.deleteUser(userId);
  if (error) throw error;
  return { user_id: userId, deleted: true, historical_data_preserved: true };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'روش درخواست پشتیبانی نمی‌شود.' }, 405);
  try {
    const body = await req.json();
    const action = String(body.action || '');
    if (action === 'login') return json(await login(String(body.username || '').trim(), String(body.password || '')));
    const admin = await requireAdmin(req);
    if (action === 'list') return json({ users: await listUsers() });
    if (action === 'create') return json({ user: await createUser(body) });
    if (action === 'update') return json({ user: await updateUser(body, admin.id) });
    if (action === 'set_active') return json(await setActive(body, admin.id));
    if (action === 'delete') return json(await deleteUser(body, admin.id));
    return json({ error: 'عملیات شناخته نشد.' }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'خطای نامشخص سرور' }, 400);
  }
});
