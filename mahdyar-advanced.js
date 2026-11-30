/* Mahdiyar advanced features: camera/gallery, file messages, letters and secure account management */
'use strict';

const MAHDIYAR_FILES_BUCKET = 'mahdiyar-files';
const MAHDIYAR_MAX_ATTACHMENTS = 5;
const MAHDIYAR_MAX_FILE_SIZE = 8 * 1024 * 1024;
let managedUsersCache = [];

function chooseItemPhoto(input) {
  const file = input?.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    alert('لطفاً یک تصویر انتخاب کن.');
    input.value = '';
    return;
  }
  if (file.size > 12 * 1024 * 1024) {
    alert('حجم تصویر باید کمتر از ۱۲ مگابایت باشد.');
    input.value = '';
    return;
  }
  const hidden = document.getElementById('iPhoto');
  const transfer = new DataTransfer();
  transfer.items.add(file);
  hidden.files = transfer.files;
  const preview = document.getElementById('itemPhotoPreview');
  const url = URL.createObjectURL(file);
  preview.innerHTML = `<img src="${url}" alt="پیش‌نمایش تصویر وسیله" style="width:110px;height:90px;object-fit:cover;border-radius:12px;border:1px solid var(--line)"><span style="display:block">${escapeAdvanced(file.name)}</span>`;
  document.getElementById('iCamera').value = '';
  document.getElementById('iGallery').value = '';
}

function escapeAdvanced(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function advancedIdbGet(key) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    } catch (e) { reject(e); }
  });
}

function advancedIdbPut(key, value) {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('ذخیره انجام نشد.'));
    } catch (e) { reject(e); }
  });
}

async function getPendingMessages() {
  return (await advancedIdbGet('pending:messages')) || [];
}

async function setPendingMessages(list) {
  return advancedIdbPut('pending:messages', list);
}

function validateAttachmentFiles(files) {
  if (files.length > MAHDIYAR_MAX_ATTACHMENTS) throw new Error(`حداکثر ${MAHDIYAR_MAX_ATTACHMENTS} فایل می‌توانی بفرستی.`);
  for (const file of files) {
    if (file.size > MAHDIYAR_MAX_FILE_SIZE) throw new Error(`حجم فایل «${file.name}» بیشتر از ۸ مگابایت است.`);
  }
}

async function uploadMessageAttachments(messageId, files) {
  const attachments = [];
  for (const file of files) {
    const safeName = file.name.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 100) || 'file';
    const path = `${cloudUser.id}/${messageId}/${crypto.randomUUID()}-${safeName}`;
    const { error } = await cloudClient.storage.from(MAHDIYAR_FILES_BUCKET).upload(path, file, {
      cacheControl: '3600', upsert: false, contentType: file.type || 'application/octet-stream'
    });
    if (error) throw error;
    attachments.push({ name: file.name, path, mime: file.type || 'application/octet-stream', size: file.size });
  }
  return attachments;
}

async function sendMessagePayload({ message, to, files = [], type = 'message', subject = '' }) {
  if (!message.trim()) throw new Error('متن پیام را بنویس.');
  validateAttachmentFiles(files);
  const record = {
    id: crypto.randomUUID(),
    sender_id: cloudUser?.id || null,
    sender_department: currentRole,
    receiver_department: to,
    message: message.trim(),
    message_type: type,
    subject: subject || null,
    attachments: [],
    created_at: new Date().toISOString()
  };

  if (!navigator.onLine || !cloudClient || !cloudUser) {
    const queue = await getPendingMessages();
    queue.unshift({ ...record, files: files.map(file => ({ file, name: file.name, type: file.type, size: file.size })) });
    await setPendingMessages(queue);
    return { queued: true };
  }

  let uploaded = [];
  try {
    uploaded = await uploadMessageAttachments(record.id, files);
    record.attachments = uploaded;
    const { error } = await cloudClient.from('group_messages').insert(record);
    if (error) throw error;
    return { queued: false };
  } catch (error) {
    if (uploaded.length) {
      await cloudClient.storage.from(MAHDIYAR_FILES_BUCKET).remove(uploaded.map(x => x.path)).catch(() => {});
    }
    throw error;
  }
}

async function flushPendingMessages() {
  if (!navigator.onLine || !cloudClient || !cloudUser) return;
  let queue = await getPendingMessages();
  if (!queue.length) return;
  const remaining = [];
  for (const pending of queue) {
    let uploaded = [];
    try {
      const files = (pending.files || []).map(x => x.file).filter(Boolean);
      uploaded = await uploadMessageAttachments(pending.id, files);
      const row = {
        id: pending.id,
        sender_id: cloudUser.id,
        sender_department: pending.sender_department,
        receiver_department: pending.receiver_department,
        message: pending.message,
        message_type: pending.message_type || 'message',
        subject: pending.subject || null,
        attachments: uploaded,
        created_at: pending.created_at
      };
      const { error } = await cloudClient.from('group_messages').insert(row);
      if (error) throw error;
    } catch (error) {
      if (uploaded.length) await cloudClient.storage.from(MAHDIYAR_FILES_BUCKET).remove(uploaded.map(x => x.path)).catch(() => {});
      remaining.push(pending);
      console.warn('Pending message sync failed:', error);
    }
  }
  await setPendingMessages(remaining);
  if (remaining.length === 0) await refreshMessages();
}

async function renderMessageRows(rows) {
  const box = document.getElementById('messagesList');
  if (!rows.length) {
    box.innerHTML = '<div class="empty">هنوز پیامی ثبت نشده است.</div>';
    return;
  }
  const html = [];
  for (const m of rows) {
    const links = [];
    for (const a of (Array.isArray(m.attachments) ? m.attachments : [])) {
      let href = '';
      if (a.path && cloudClient && cloudUser && navigator.onLine) {
        const { data } = await cloudClient.storage.from(MAHDIYAR_FILES_BUCKET).createSignedUrl(a.path, 3600);
        href = data?.signedUrl || '';
      } else if (a.localUrl) href = a.localUrl;
      if (href) links.push(`<a class="btn secondary" style="margin:4px" href="${escapeAdvanced(href)}" target="_blank" rel="noopener">📎 ${escapeAdvanced(a.name || 'پیوست')}</a>`);
      else links.push(`<span class="muted">📎 ${escapeAdvanced(a.name || 'پیوست')} (در انتظار همگام‌سازی)</span>`);
    }
    html.push(`<div class="item"><div class="grow"><b>${m.message_type === 'letter' ? '✉️ نامه رسمی' : '💬 پیام'} · ${escapeAdvanced(m.sender_department || 'بخش')}</b><div class="muted">به: ${escapeAdvanced(m.receiver_department || 'همه')} · ${new Date(m.created_at || Date.now()).toLocaleString('fa-IR')}</div>${m.subject ? `<strong>${escapeAdvanced(m.subject)}</strong>` : ''}<div style="white-space:pre-wrap;line-height:1.9;margin-top:5px">${escapeAdvanced(m.message || '')}</div>${links.length ? `<div style="margin-top:8px">${links.join('')}</div>` : ''}</div></div>`);
  }
  box.innerHTML = html.join('');
}

window.refreshMessages = async function () {
  const box = document.getElementById('messagesList');
  if (!box) return;
  let rows = [];
  if (cloudClient && cloudUser && navigator.onLine) {
    try {
      const { data, error } = await cloudClient.from('group_messages')
        .select('id,sender_id,sender_department,receiver_department,message,message_type,subject,attachments,created_at')
        .order('created_at', { ascending: false }).limit(100);
      if (error) throw error;
      rows = data || [];
    } catch (error) { console.warn('Message fetch failed:', error); }
  }
  const queued = await getPendingMessages().catch(() => []);
  const local = (() => { try { return JSON.parse(localStorage.getItem('mahdiyar_local_messages') || '[]'); } catch { return []; } })();
  const visible = rows.filter(m => m.sender_department === currentRole || m.receiver_department === 'همه' || m.receiver_department === currentRole || currentRole === 'مدیریت');
  const pendingVisible = queued.filter(m => m.sender_department === currentRole || m.receiver_department === 'همه' || m.receiver_department === currentRole || currentRole === 'مدیریت').map(m => ({ ...m, attachments: (m.files || []).map(f => ({ name: f.name })) }));
  const localVisible = local.filter(m => m.sender_department === currentRole || m.receiver_department === 'همه' || m.receiver_department === currentRole || currentRole === 'مدیریت');
  const all = [...pendingVisible, ...localVisible, ...visible].sort((a,b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  await renderMessageRows(all);
};

window.sendGroupMessage = async function () {
  const input = document.getElementById('msgFiles');
  const files = [...(input?.files || [])];
  try {
    const result = await sendMessagePayload({ message: document.getElementById('msgBody').value, to: document.getElementById('msgTo').value, files });
    document.getElementById('msgBody').value = '';
    if (input) input.value = '';
    document.getElementById('msgFilesPreview').textContent = '';
    await refreshMessages();
    alert(result.queued ? 'پیام در صف ارسال قرار گرفت و هنگام اتصال ارسال می‌شود.' : 'پیام با موفقیت ارسال شد.');
  } catch (error) { alert('ارسال پیام انجام نشد: ' + (error.message || 'خطای نامشخص')); }
};

window.sendLetterToDept = async function () {
  const date = document.getElementById('letterDate').value || today();
  const no = document.getElementById('letterNo').value.trim();
  const toName = document.getElementById('letterTo').value.trim();
  const subject = document.getElementById('letterSubject').value.trim();
  const body = document.getElementById('letterBody').value.trim();
  const signer = document.getElementById('letterSigner').value.trim();
  if (!subject || !body) return alert('موضوع و متن نامه را کامل کن.');
  const message = `شماره: ${no || '—'}\nتاریخ: ${faDate(date)}\nگیرنده: ${toName || '—'}\n\n${body}\n\nبا احترام\n${signer || currentRole}`;
  const files = [...(document.getElementById('letterFiles')?.files || [])];
  try {
    const result = await sendMessagePayload({ message, to: document.getElementById('letterRecipient').value, files, type: 'letter', subject });
    document.getElementById('letterFiles').value = '';
    await refreshMessages();
    alert(result.queued ? 'نامه در صف ارسال قرار گرفت و هنگام اتصال ارسال می‌شود.' : 'نامه برای بخش انتخاب‌شده ارسال شد.');
  } catch (error) { alert('ارسال نامه انجام نشد: ' + (error.message || 'خطای نامشخص')); }
};

async function callAdminFunction(body) {
  if (!cloudClient || !cloudUser || currentRole !== 'مدیریت') throw new Error('فقط مدیر سامانه اجازه این عملیات را دارد.');
  const { data, error } = await cloudClient.functions.invoke('mahdiyar-admin', { body });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data;
}

window.refreshManagedUsers = async function () {
  const box = document.getElementById('managedUsersList');
  if (!box) return;
  box.innerHTML = '<div class="muted">در حال دریافت فهرست حساب‌ها...</div>';
  try {
    const data = await callAdminFunction({ action: 'list' });
    managedUsersCache = data.users || [];
    box.innerHTML = managedUsersCache.length ? managedUsersCache.map(user => `<div class="item"><div class="grow"><strong>${escapeAdvanced(user.username || user.department)}</strong><div class="muted">بخش: ${escapeAdvanced(user.department)} · ${user.is_active ? 'فعال' : 'غیرفعال'}</div><div class="muted">${escapeAdvanced(user.email || '')}</div></div><div class="actions"><button class="small secondary" onclick="editManagedUser('${escapeAdvanced(user.user_id)}')">ویرایش</button><button class="small secondary" onclick="toggleManagedUser('${escapeAdvanced(user.user_id)}',${user.is_active ? 'false' : 'true'})">${user.is_active ? 'غیرفعال‌کردن' : 'فعال‌کردن'}</button><button class="small danger" onclick="deleteManagedUser('${escapeAdvanced(user.user_id)}')">حذف</button></div></div>`).join('') : '<div class="empty">حسابی پیدا نشد.</div>';
  } catch (error) {
    box.innerHTML = `<div class="empty">دریافت فهرست حساب‌ها ممکن نشد: ${escapeAdvanced(error.message)}<br>تابع امن «mahdiyar-admin» باید در Supabase منتشر و پیکربندی شود.</div>`;
  }
};

window.clearManagedUserForm = function () {
  document.getElementById('admUserId').value = '';
  document.getElementById('admUserName').value = '';
  document.getElementById('admUserDepartment').value = 'تبلیغات';
  document.getElementById('admUserPassword').value = '';
};

window.editManagedUser = function (id) {
  const user = managedUsersCache.find(x => x.user_id === id);
  if (!user) return;
  document.getElementById('admUserId').value = user.user_id;
  document.getElementById('admUserName').value = user.username || '';
  document.getElementById('admUserDepartment').value = user.department || 'تبلیغات';
  document.getElementById('admUserPassword').value = '';
  document.getElementById('admUserName').scrollIntoView({ behavior: 'smooth', block: 'center' });
};

window.saveManagedUser = async function () {
  const userId = document.getElementById('admUserId').value;
  const username = document.getElementById('admUserName').value.trim();
  const department = document.getElementById('admUserDepartment').value;
  const password = document.getElementById('admUserPassword').value;
  if (!username) return alert('نام کاربری را وارد کن.');
  if (!userId && password.length < 6) return alert('رمز حساب جدید باید حداقل ۶ نویسه باشد.');
  if (userId && password && password.length < 6) return alert('رمز جدید باید حداقل ۶ نویسه باشد.');
  try {
    await callAdminFunction(userId ? { action: 'update', user_id: userId, username, department, password: password || undefined } : { action: 'create', username, department, password });
    clearManagedUserForm();
    await refreshManagedUsers();
    alert('اطلاعات حساب ذخیره شد.');
  } catch (error) { alert('ذخیره حساب انجام نشد: ' + (error.message || 'خطای نامشخص')); }
};

window.toggleManagedUser = async function (id, active) {
  if (!confirm(active ? 'این حساب دوباره فعال شود؟' : 'این حساب غیرفعال شود؟')) return;
  try { await callAdminFunction({ action: 'set_active', user_id: id, is_active: active }); await refreshManagedUsers(); }
  catch (error) { alert('تغییر وضعیت حساب انجام نشد: ' + error.message); }
};

window.deleteManagedUser = async function (id) {
  const user = managedUsersCache.find(x => x.user_id === id);
  if (!user || !confirm(`حساب «${user.username || user.department}» حذف شود؟ اطلاعات تاریخی تجهیزات و امانت‌ها حذف نخواهد شد.`)) return;
  try { await callAdminFunction({ action: 'delete', user_id: id }); await refreshManagedUsers(); alert('حساب حذف شد؛ اطلاعات تاریخی بخش حفظ شده است.'); }
  catch (error) { alert('حذف حساب انجام نشد: ' + error.message); }
};

const previousUnlockAdmin = window.unlockAdmin;
window.unlockAdmin = async function () {
  if (typeof previousUnlockAdmin === 'function') await previousUnlockAdmin();
  if (!document.getElementById('adminGate').classList.contains('hidden')) await refreshManagedUsers();
};

const msgFiles = document.getElementById('msgFiles');
if (msgFiles) msgFiles.addEventListener('change', () => {
  const files = [...msgFiles.files];
  const preview = document.getElementById('msgFilesPreview');
  try { validateAttachmentFiles(files); preview.textContent = files.map(f => `${f.name} (${(f.size/1024/1024).toFixed(1)} مگابایت)`).join('، ') || ''; }
  catch (error) { alert(error.message); msgFiles.value = ''; preview.textContent = ''; }
});

window.addEventListener('online', () => { if (cloudUser) flushPendingMessages().catch(console.warn); });



/* Wrap the existing successful sign-in flow to drain locally queued messages. */
const existingLoginApp = window.loginApp;
window.loginApp = async function () {
  await existingLoginApp();
  if (cloudUser && navigator.onLine) {
    await flushPendingMessages().catch(error => console.warn('Pending messages:', error));
    await refreshMessages();
  }
};

window.loginApp = async function () {
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value;
  const errorBox = document.getElementById('loginError');
  errorBox.textContent = '';
  if (!username || !password) { errorBox.textContent = 'نام کاربری و رمز عبور را وارد کن.'; return; }
  if (!navigator.onLine) { errorBox.textContent = 'برای تأیید هویت حساب، اتصال اینترنت لازم است.'; return; }
  if (window.mahdiyarReady && !await window.mahdiyarReady) { errorBox.textContent = 'آماده‌سازی ذخیره‌سازی ناموفق بود.'; return; }
  try {
    if (!initCloud()) throw new Error('اتصال به سرویس حساب‌های کاربری آماده نیست.');
    let authData;
    const known = MAHDIYAR_DEPARTMENTS[username];
    if (known) {
      const result = await cloudClient.auth.signInWithPassword({ email: known.email, password });
      if (result.error) throw result.error;
      authData = result.data;
    } else {
      const { data, error } = await cloudClient.functions.invoke('mahdiyar-admin', { body: { action: 'login', username, password } });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      if (!data?.session?.access_token || !data?.session?.refresh_token) throw new Error('پاسخ ورود از سرور معتبر نیست.');
      const result = await cloudClient.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
      if (result.error) throw result.error;
      authData = result.data;
    }
    cloudUser = authData.user;
    const { data: profile, error: profileError } = await cloudClient.from('profiles').select('department,role,username').eq('user_id', cloudUser.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile) throw new Error('برای این حساب، مشخصات دسترسی ثبت نشده است.');
    currentRole = profile.department;
    if (currentRole === 'مدیریت' && profile.role !== 'admin') throw new Error('این حساب مجوز مدیریت ندارد.');
    if (currentRole !== 'مدیریت' && profile.role === 'admin') throw new Error('نقش حساب با بخش آن مطابقت ندارد.');
    activeDepartment = currentRole === 'مدیریت' ? 'تبلیغات' : currentRole;
    await startSessionRecord();
    if (currentRole === 'مدیریت') await loadGlobalSettings();
    await readAll();
    try {
      const found = await cloudLoadDepartment();
      if (!found) await persist();
    } catch (syncError) { console.warn('Department data sync:', syncError); }
    sessionPass = password;
    sessionStorage.setItem('mahdiyar_session', 'ok');
    sessionStorage.setItem('mahdiyar_department', currentRole);
    document.getElementById('loginGate').classList.add('hidden');
    document.querySelector('header').classList.remove('locked');
    document.querySelector('main').classList.remove('locked');
    document.querySelector('nav').classList.remove('locked');
    document.body.classList.add('app-ready');
    document.getElementById('loginPass').value = '';
    renderAll();
    showDeptContext();
    document.querySelectorAll('#settings button[onclick="openAdmin()"]').forEach(button => button.style.display = currentRole === 'مدیریت' ? 'inline-flex' : 'none');
    await refreshMessages();
    renderReceived();
    if (groupMessagesChannel) { await cloudClient.removeChannel(groupMessagesChannel).catch(() => {}); groupMessagesChannel = null; }
    groupMessagesChannel = cloudClient.channel('mahdiyar-group-messages-' + cloudUser.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'group_messages' }, () => refreshMessages())
      .subscribe();
    await flushPendingMessages();
  } catch (error) {
    console.error('Mahdiyar login:', error);
    if (activeSessionId && cloudUser) { try { await endSessionRecord(); } catch (_) {} }
    if (cloudClient) { try { await cloudClient.auth.signOut(); } catch (_) {} }
    cloudUser = null; activeSessionId = null; sessionStorage.removeItem('mahdiyar_session_id');
    errorBox.textContent = 'ورود انجام نشد: ' + (error.message || 'اطلاعات ورود یا دسترسی را بررسی کن.');
  }
};

const originalSaveItem = window.saveItem;
window.saveItem = async function () {
  const input = document.getElementById('iPhoto');
  const file = input?.files?.[0];
  if (file && file.type.startsWith('image/') && file.size > 900 * 1024) {
    try {
      const image = await new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('خواندن تصویر ناموفق بود.')); };
        img.src = url;
      });
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (blob) {
        const compressed = new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg', lastModified: Date.now() });
        const transfer = new DataTransfer(); transfer.items.add(compressed); input.files = transfer.files;
      }
    } catch (error) { console.warn('Image compression skipped:', error); }
  }
  return originalSaveItem();
};
