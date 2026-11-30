/* Mahdiyar departments, borrowed items, group messages and cloud sync */
const MAHDIYAR_DEPARTMENTS = {
  'تبلیغات': {email:'tablighat@mahdyar.app'},
  'رسانه': {email:'resaneh@mahdyar.app'},
  'برق': {email:'bargh@mahdyar.app'},
  'تدارکات': {email:'tadarokat@mahdyar.app'},
  'صوت': {email:'sout@mahdyar.app'},
  'مدیریت': {email:'modiriat@mahdyar.app'}
};

let currentRole='تبلیغات', cloudClient=null, cloudUser=null, cloudReady=false;
let sessionPass='', activeSessionId=null, groupMessagesChannel=null;

const CLOUD_STORE='mahdiyar_cloud_config_v2';
const MAHDIYAR_PROJECT_URL='https://pemmcpmwkqxqmgrprajp.supabase.co';
const DEFAULT_CLOUD_CONFIG={
  url:MAHDIYAR_PROJECT_URL,
  anon:'sb_publishable_KHGTw9cUwUAtlKx_g179zw_PujnwOLx'
};

function getCloudConfig(){
  try {
    const saved=JSON.parse(localStorage.getItem(CLOUD_STORE)||'null');
    if(saved && saved.url===MAHDIYAR_PROJECT_URL && saved.anon) return saved;
    return DEFAULT_CLOUD_CONFIG;
  } catch(_) {
    return DEFAULT_CLOUD_CONFIG;
  }
}

function initCloud(){
  const c=getCloudConfig();
  cloudClient=null;
  cloudReady=false;
  if(!c.url || !c.anon || !window.supabase?.createClient) return false;
  try {
    cloudClient=window.supabase.createClient(c.url,c.anon,{
      auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}
    });
    cloudReady=true;
    return true;
  } catch(e) {
    console.error(e);
    return false;
  }
}

function showCloudHelp(){
  alert('برای اتصال آنلاین، پروژه Supabase و جدول‌های آن باید آماده باشند. شش حساب کاربری باید در Authentication ساخته شده و هر حساب در جدول profiles به بخش خودش متصل شده باشد. کلید موردنیاز برنامه فقط کلید عمومی (publishable/anon) است؛ هرگز کلید secret یا service_role را در برنامه قرار نده.');
}

async function saveCloudSettings(){
  const url=$('cloudUrl').value.trim().replace(/\/$/,'');
  const anon=$('cloudAnon').value.trim();
  const status=$('cloudStatus');

  if(url!==MAHDIYAR_PROJECT_URL || !anon){
    status.textContent='آدرس پروژه باید مربوط به پروژه مهدیار باشد و کلید عمومی وارد شود.';
    return;
  }

  localStorage.setItem(CLOUD_STORE,JSON.stringify({url,anon}));
  if(!initCloud()){
    status.textContent='کتابخانه اتصال بارگذاری نشد؛ اینترنت را بررسی و صفحه را تازه‌سازی کن.';
    return;
  }

  try {
    const response=await fetch(url+'/auth/v1/health',{headers:{apikey:anon}});
    if(!response.ok) throw new Error('پاسخ سرور '+response.status);
    status.textContent='اتصال به Supabase برقرار شد. اکنون با حساب همان بخش و رمز آن وارد شو.';
  } catch(e) {
    status.textContent='ارتباط برقرار نشد: '+(e.message||'آدرس و کلید عمومی را بررسی کن.');
  }
}

function localDataSave(){
  return new Promise((resolve,reject)=>{
    try {
      const t=db.transaction(STORE,'readwrite');
      t.objectStore(STORE).put(
        {items,loans,letters,receivedLoans,categories},
        'app:'+activeDepartment
      );
      t.oncomplete=resolve;
      t.onerror=()=>reject(t.error);
      t.onabort=()=>reject(t.error||new Error('ذخیره محلی لغو شد.'));
    } catch(e) {
      reject(e);
    }
  });
}

async function cloudLoadDepartment(){
  if(!cloudClient || !cloudUser || !navigator.onLine) return false;

  const {data,error}=await cloudClient
    .from('department_data')
    .select('payload')
    .eq('department',activeDepartment)
    .maybeSingle();

  if(error) throw error;

  if(data?.payload){
    const d=data.payload;
    items=Array.isArray(d.items)?d.items:[];
    loans=Array.isArray(d.loans)?d.loans:[];
    letters=Array.isArray(d.letters)?d.letters:[];
    receivedLoans=Array.isArray(d.receivedLoans)?d.receivedLoans:[];
    categories=Array.isArray(d.categories)&&d.categories.length?d.categories:categories;
    window.mahdiyarCategories=categories;
    await localDataSave();
    return true;
  }
  return false;
}

const oldPersist=persist;
persist=async function(){
  await oldPersist();

  if(cloudClient && cloudUser && navigator.onLine){
    try {
      const payload={items,loans,letters,receivedLoans,categories};
      const {error}=await cloudClient
        .from('department_data')
        .upsert(
          {department:activeDepartment,payload,updated_at:new Date().toISOString()},
          {onConflict:'department'}
        );

      if(error) throw error;
      cloudSyncStatus('همگام‌سازی آنلاین انجام شد.');
    } catch(e) {
      console.warn('Cloud sync pending:',e);
      cloudSyncStatus('اطلاعات روی این گوشی ذخیره شد؛ همگام‌سازی آنلاین انجام نشد.');
    }
  }
};

function cloudSyncStatus(msg){
  const el=$('cloudStatus');
  if(el) el.textContent=msg;
}

async function loadGlobalSettings(){
  if(!cloudClient || !cloudUser || !navigator.onLine) return;

  try {
    // ستون id در جدول global_settings از نوع integer است.
    const {data,error}=await cloudClient
      .from('global_settings')
      .select('settings')
      .eq('id',1)
      .maybeSingle();

    if(error) throw error;

    if(data?.settings){
      visualSettings={
        ...defaultVisual,
        ...data.settings,
        nav:{...defaultVisual.nav,...(data.settings.nav||{})}
      };
      localStorage.setItem(ADMIN_STORE,JSON.stringify(visualSettings));
      applyVisualSettings();
    }
  } catch(e) {
    console.warn('Global settings sync:',e);
  }
}

const originalSaveAdminSettings=window.saveAdminSettings;
window.saveAdminSettings=async function(){
  if(typeof originalSaveAdminSettings==='function'){
    await originalSaveAdminSettings();
  }

  if(cloudClient && cloudUser && navigator.onLine && currentRole==='مدیریت'){
    try {
      const {error}=await cloudClient
        .from('global_settings')
        .upsert(
          {id:1,settings:visualSettings,updated_at:new Date().toISOString()},
          {onConflict:'id'}
        );

      if(error) throw error;
      cloudSyncStatus('تنظیمات سراسری برای همه کاربران ذخیره شد.');
    } catch(e) {
      alert('تنظیمات روی این گوشی ذخیره شد، اما همگام‌سازی سراسری انجام نشد: '+e.message);
    }
  }
};

function showDeptContext(){
  let h=$('deptContext');

  if(!h){
    h=document.createElement('div');
    h.id='deptContext';
    h.className='notice';
    $('home')?.insertBefore(h,$('home').children[1]||null);
  }

  h.innerHTML=`بخش فعال: <b>${esc(currentRole)}</b>${
    currentRole==='مدیریت'
      ? `<div style="margin-top:8px">
           <label>مشاهده و مدیریت اطلاعات بخش</label>
           <select id="adminDeptSelect" onchange="switchDepartment(this.value)">
             ${Object.keys(MAHDIYAR_DEPARTMENTS)
               .filter(x=>x!=='مدیریت')
               .map(x=>`<option ${x===activeDepartment?'selected':''}>${x}</option>`)
               .join('')}
           </select>
         </div>`
      : ''
  }`;
}

async function switchDepartment(dept){
  if(currentRole!=='مدیریت' || !MAHDIYAR_DEPARTMENTS[dept] || dept==='مدیریت') return;

  activeDepartment=dept;
  await readAll();

  if(cloudUser && navigator.onLine){
    try {
      const found=await cloudLoadDepartment();
      if(!found) await persist();
    } catch(e) {
      console.warn(e);
      cloudSyncStatus('بارگذاری اطلاعات این بخش از سرور ناموفق بود.');
    }
  }

  renderAll();
  showDeptContext();
}

async function startSessionRecord(){
  if(!cloudClient || !cloudUser) {
    throw new Error('اتصال حساب ابری برای ثبت نشست برقرار نیست.');
  }

  const {data,error}=await cloudClient
    .from('app_sessions')
    .insert({
      user_id:cloudUser.id,
      department:currentRole,
      user_email:cloudUser.email||'',
      status:'فعال'
    })
    .select('id')
    .single();

  if(error) throw error;

  activeSessionId=data.id;
  sessionStorage.setItem('mahdiyar_session_id',activeSessionId);
}

async function endSessionRecord(){
  const id=activeSessionId||sessionStorage.getItem('mahdiyar_session_id');
  if(!id || !cloudClient || !cloudUser) return;

  const {error}=await cloudClient
    .from('app_sessions')
    .update({
      ended_at:new Date().toISOString(),
      status:'پایان‌یافته'
    })
    .eq('id',id)
    .eq('user_id',cloudUser.id);

  if(error) throw error;

  activeSessionId=null;
  sessionStorage.removeItem('mahdiyar_session_id');
}

async function loginApp(){
  const user=$('loginUser').value.trim();
  const pass=$('loginPass').value;
  const err=$('loginError');
  const entry=MAHDIYAR_DEPARTMENTS[user];

  if(!entry){
    err.textContent='نام کاربری یا رمز عبور صحیح نیست.';
    $('loginPass').value='';
    return;
  }

  if(!navigator.onLine){
    err.textContent='برای ورود امن، اتصال اینترنت لازم است.';
    return;
  }

  if(window.mahdiyarReady && !await window.mahdiyarReady){
    err.textContent='آماده‌سازی ذخیره‌سازی ناموفق بود.';
    return;
  }

  try {
    const cfg=getCloudConfig();

    if(!cfg.url || !cfg.anon){
      err.textContent='اتصال Supabase تنظیم نشده است.';
      return;
    }

    if(!initCloud()) throw new Error('کتابخانه یا تنظیمات Supabase آماده نیست.');

    currentRole=user;
    activeDepartment=user==='مدیریت'?'تبلیغات':user;
    cloudUser=null;

    const {data,error}=await cloudClient.auth.signInWithPassword({
      email:entry.email,
      password:pass
    });

    if(error) throw error;
    cloudUser=data.user;

    const {data:profile,error:profileError}=await cloudClient
      .from('profiles')
      .select('department,role')
      .eq('user_id',data.user.id)
      .maybeSingle();

    if(profileError) throw profileError;
    if(!profile || profile.department!==user){
      throw new Error('دسترسی این حساب در جدول profiles درست تعریف نشده است.');
    }
    if(user==='مدیریت' && profile.role!=='admin'){
      throw new Error('این حساب در پایگاه‌داده مدیر کل نیست.');
    }
    if(user!=='مدیریت' && profile.role==='admin'){
      throw new Error('نقش این حساب با بخش انتخاب‌شده مطابقت ندارد.');
    }

    await startSessionRecord();

    if(user==='مدیریت') activeDepartment='تبلیغات';

    await loadGlobalSettings();
    await readAll();

    try {
      const found=await cloudLoadDepartment();
      if(!found) await persist();
    } catch(e) {
      console.warn(e);
      cloudSyncStatus('داده محلی بارگذاری شد؛ همگام‌سازی آنلاین نیاز به بررسی دارد.');
    }

    sessionPass=pass;
    sessionStorage.setItem('mahdiyar_session','ok');
    sessionStorage.setItem('mahdiyar_department',user);

    $('loginGate').classList.add('hidden');
    document.querySelector('header').classList.remove('locked');
    document.querySelector('main').classList.remove('locked');
    document.querySelector('nav').classList.remove('locked');
    document.body.classList.add('app-ready');

    $('loginPass').value='';
    err.textContent='';
    renderAll();
    showDeptContext();

    $('settings').querySelectorAll('button[onclick="openAdmin()"]')
      .forEach(b=>b.style.display=user==='مدیریت'?'inline-flex':'none');

    await refreshMessages();
    renderReceived();

    try {
      if(groupMessagesChannel){
        await cloudClient.removeChannel(groupMessagesChannel).catch(()=>{});
        groupMessagesChannel=null;
      }
      groupMessagesChannel=cloudClient
        .channel('mahdiyar-group-messages-'+data.user.id)
        .on(
          'postgres_changes',
          {event:'INSERT',schema:'public',table:'group_messages'},
          ()=>refreshMessages()
        )
        .subscribe();
    } catch(e) { console.warn('Realtime messages unavailable:',e); } 

  } catch(e) {
    console.error(e);

    if(activeSessionId && cloudUser){
      try { await endSessionRecord(); } catch(_) {}
    }

    if(cloudClient){
      try { await cloudClient.auth.signOut(); } catch(_) {}
    }

    cloudUser=null;
    activeSessionId=null;
    sessionStorage.removeItem('mahdiyar_session_id');
    err.textContent='ورود انجام نشد: '+(e.message||'اطلاعات ورود یا دسترسی پایگاه‌داده را بررسی کن.');
  }
}

async function logoutApp(){
  try {
    await endSessionRecord();
  } catch(e) {
    console.warn('Session close failed:',e);
    cloudSyncStatus('خروج انجام شد، اما ثبت زمان خروج در سرور ناموفق بود.');
  }

  sessionStorage.removeItem('mahdiyar_session');
  sessionStorage.removeItem('mahdiyar_department');
  sessionStorage.removeItem('mahdiyar_session_id');

  if(cloudClient){
    if(groupMessagesChannel){
      try { await cloudClient.removeChannel(groupMessagesChannel); } catch(_) {}
      groupMessagesChannel=null;
    }
    try { await cloudClient.auth.signOut(); } catch(_) {}
  }

  cloudUser=null;
  currentRole='';
  sessionPass='';
  activeSessionId=null;

  $('loginGate').classList.remove('hidden');
  $('welcomeGate').classList.add('hidden');
  document.querySelector('header').classList.add('locked');
  document.querySelector('main').classList.add('locked');
  document.querySelector('nav').classList.add('locked');
  document.body.classList.remove('app-ready');
  $('loginUser').value='';
  $('loginPass').value='';
}

function openReceivedForm(){
  $('rName').value='';
  $('rPerson').value='';
  $('rPhone').value='';
  $('rQty').value=1;
  $('rOut').value=today();
  $('rDue').value=today();
  $('rNote').value='';
  $('receivedForm').classList.remove('hidden');
}

async function saveReceived(){
  const name=$('rName').value.trim();
  const person=$('rPerson').value.trim();
  const qty=Number($('rQty').value);

  if(!name || !person || qty<1){
    return alert('نام وسیله، امانت‌دهنده و تعداد را کامل کن.');
  }

  receivedLoans.unshift({
    id:uid(),
    name,
    person,
    phone:$('rPhone').value.trim(),
    qty,
    out:$('rOut').value,
    due:$('rDue').value,
    note:$('rNote').value,
    returned:false,
    created:today()
  });

  await persist();
  $('receivedForm').classList.add('hidden');
  renderReceived();
}

async function returnReceived(id){
  const x=receivedLoans.find(v=>v.id===id);
  if(x && confirm('بازگشت این وسیله به امانت‌دهنده ثبت شود؟')){
    x.returned=true;
    x.returnDate=today();
    await persist();
    renderReceived();
  }
}

function renderReceived(){
  const box=$('receivedList');
  if(!box) return;

  box.innerHTML=receivedLoans.length
    ? receivedLoans.map(x=>`
        <div class="item">
          <div class="grow">
            <b>${esc(x.name)} · ${fa(x.qty)} عدد</b>
            <div class="muted">امانت‌دهنده: ${esc(x.person)} ${x.phone?'· '+esc(x.phone):''}</div>
            <div class="muted">دریافت: ${faDate(x.out)} · موعد بازگشت: ${faDate(x.due)}</div>
            <span class="pill ${x.returned?'green':x.due&&x.due<today()?'red':''}">
              ${x.returned?'به امانت‌دهنده بازگردانده شد':x.due&&x.due<today()?'موعد گذشته':'نزد گروه'}
            </span>
          </div>
          <div>${!x.returned?`<button class="small" onclick="returnReceived('${x.id}')">ثبت بازگشت</button>`:''}</div>
        </div>
      `).join('')
    : '<div class="empty">هنوز امانت گرفته‌شده‌ای ثبت نشده است.</div>';
}

function localMessages(){
  try {
    return JSON.parse(localStorage.getItem('mahdiyar_local_messages')||'[]');
  } catch(_) {
    return [];
  }
}

async function refreshMessages(){
  const box=$('messagesList');
  if(!box) return;

  let list=localMessages();

  if(cloudClient && cloudUser && navigator.onLine){
    try {
      const {data,error}=await cloudClient
        .from('group_messages')
        .select('id,sender_id,sender_department,receiver_department,message,created_at')
        .order('created_at',{ascending:false})
        .limit(100);

      if(error) throw error;
      list=data||[];
    } catch(e) {
      console.warn('Messages load:',e);
    }
  }

  const visible=list.filter(m=>
    m.sender_department===currentRole ||
    m.receiver_department==='همه' ||
    m.receiver_department===currentRole ||
    currentRole==='مدیریت'
  );

  box.innerHTML=visible.length
    ? visible.map(m=>`
        <div class="item">
          <div class="grow">
            <b>${esc(m.sender_department||'بخش')}</b>
            <div class="muted">
              به: ${esc(m.receiver_department||'همه')} ·
              ${new Date(m.created_at||Date.now()).toLocaleString('fa-IR')}
            </div>
            <div style="white-space:pre-wrap;line-height:1.9">${esc(m.message||'')}</div>
          </div>
        </div>
      `).join('')
    : '<div class="empty">هنوز پیامی ثبت نشده است.</div>';
}

async function sendGroupMessage(){
  const message=$('msgBody').value.trim();
  const to=$('msgTo').value;

  if(!message) return alert('متن پیام را بنویس.');

  if(!cloudUser || !cloudClient){
    return alert('نشست ورود معتبر نیست؛ یک‌بار خارج شو و دوباره وارد شو.');
  }

  const msg={
    sender_id:cloudUser.id,
    sender_department:currentRole,
    receiver_department:to,
    message,
    created_at:new Date().toISOString()
  };

  if(cloudClient && cloudUser && navigator.onLine){
    const {error}=await cloudClient.from('group_messages').insert(msg);
    if(error){
      alert('ارسال آنلاین انجام نشد: '+error.message);
      return;
    }
  } else {
    const list=localMessages();
    list.unshift(msg);
    localStorage.setItem('mahdiyar_local_messages',JSON.stringify(list.slice(0,200)));
  }

  $('msgBody').value='';
  await refreshMessages();
}

function smsLogList(){
  try {
    return JSON.parse(localStorage.getItem('mahdiyar_sms_history')||'[]');
  } catch(_) {
    return [];
  }
}

async function sendBulkSms(){
  const nums=$('smsRecipients').value
    .replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .split(/[;,،\s]+/)
    .map(x=>x.trim())
    .filter(x=>/^\+?\d{10,15}$/.test(x));

  const body=$('smsBody').value.trim();

  if(!nums.length || !body){
    return alert('حداقل یک شماره معتبر و متن پیامک را وارد کن.');
  }

  const rec={
    department:currentRole,
    numbers:nums,
    body,
    created_at:new Date().toISOString(),
    method:'native-sms'
  };

  const hist=smsLogList();
  hist.unshift(rec);
  localStorage.setItem('mahdiyar_sms_history',JSON.stringify(hist.slice(0,100)));

  if(cloudClient && cloudUser && navigator.onLine){
    try {
      // ساختار sms_logs: user_id, department, phone, message, created_at
      const rows=nums.map(phone=>({
        user_id:cloudUser.id,
        department:currentRole,
        phone,
        message:body
      }));

      const {error}=await cloudClient.from('sms_logs').insert(rows);
      if(error) console.warn('SMS log sync:',error);
    } catch(e) {
      console.warn('SMS log sync:',e);
    }
  }

  $('smsHistory').textContent=
    'درخواست پیامک در سوابق این گوشی ثبت شد. ارسال نهایی پس از تأیید در برنامه پیامک انجام می‌شود.';

  location.href='sms:'+encodeURIComponent(nums.join(','))+'?body='+encodeURIComponent(body);
}

function fillSmsReport(){
  const total=items.reduce((s,x)=>s+Number(x.qty||0),0);
  const loaned=loans.filter(x=>!x.returned).reduce((s,x)=>s+Number(x.qty||0),0);
  const borrowed=receivedLoans.filter(x=>!x.returned).reduce((s,x)=>s+Number(x.qty||0),0);

  $('smsBody').value=
    `گزارش ${currentRole} | گروه جهادی مهدیار\n`+
    `تاریخ: ${faDate(today())}\n`+
    `تعداد اقلام: ${fa(items.length)}\n`+
    `مجموع تعداد موجودی: ${fa(total)}\n`+
    `امانت داده‌شده فعال: ${fa(loaned)}\n`+
    `امانت گرفته‌شده فعال: ${fa(borrowed)}`;
}

function renderSmsHistory(){
  const el=$('smsHistory');
  if(!el) return;

  const h=smsLogList();
  if(h.length){
    el.textContent='آخرین درخواست: '+
      new Date(h[0].created_at).toLocaleString('fa-IR')+
      ' · '+h[0].numbers.join('، ');
  }
}

const oldShowPage=window.showPage;
window.showPage=function(p){
  if(typeof oldShowPage==='function') oldShowPage(p);
  if(p==='received') renderReceived();
  if(p==='communications'){
    refreshMessages();
    renderSmsHistory();
  }
  if(p==='sessions') refreshSessionHistory();
};

async function refreshSessionHistory(){
  const box=$('sessionHistoryList');
  if(!box) return;

  if(!cloudClient || !cloudUser || currentRole!=='مدیریت'){
    box.innerHTML='<div class="empty">برای مشاهده سوابق، با حساب مدیر کل و اتصال اینترنت وارد شو.</div>';
    return;
  }

  box.innerHTML='<div class="muted">در حال دریافت سوابق نشست‌ها...</div>';

  try {
    const {data,error}=await cloudClient
      .from('app_sessions')
      .select('id,department,user_email,started_at,ended_at,status')
      .order('started_at',{ascending:false})
      .limit(200);

    if(error) throw error;

    box.innerHTML=(data||[]).length
      ? data.map(s=>{
          const started=s.started_at
            ? new Date(s.started_at).toLocaleString('fa-IR')
            : '—';
          const ended=s.ended_at
            ? new Date(s.ended_at).toLocaleString('fa-IR')
            : 'هنوز ثبت نشده';
          const active=s.status==='فعال';

          return `
            <div class="item">
              <div class="grow">
                <b>${esc(s.department||'—')} · ${esc(s.user_email||'بدون ایمیل')}</b>
                <div class="muted">ورود: ${esc(started)}</div>
                <div class="muted">خروج: ${esc(ended)}</div>
                <span class="pill ${active?'green':'red'}">${esc(s.status||'نامشخص')}</span>
              </div>
            </div>
          `;
        }).join('')
      : '<div class="empty">هنوز سابقه نشستی ثبت نشده است.</div>';

  } catch(e) {
    box.innerHTML='<div class="empty">دریافت سوابق ناموفق بود: '+
      esc(e.message||'خطای نامشخص')+'</div>';
  }
}

window.unlockAdmin=async function(){
  if(currentRole!=='مدیریت'){
    $('adminLockError').textContent='فقط حساب مدیریت به این پنل دسترسی دارد.';
    return;
  }

  if(!cloudUser || !sessionPass || $('adminPassword').value!==sessionPass){
    $('adminLockError').textContent='رمز مدیر صحیح نیست.';
    return;
  }

  $('adminLock').classList.add('hidden');
  $('adminGate').classList.remove('hidden');

  $('admTheme').value=visualSettings.theme;
  $('admAccent').value=visualSettings.accent;
  $('admFont').value=visualSettings.font;
  $('admSize').value=visualSettings.size;
  $('admMotion').checked=visualSettings.motion;
  $('admWelcomeTitle').value=visualSettings.welcomeTitle;
  $('admWelcomeSubtitle').value=visualSettings.welcomeSubtitle;
  $('admAppTitle').value=visualSettings.appTitle;
  $('admAppSubtitle').value=visualSettings.appSubtitle;

  document.querySelectorAll('[data-nav]').forEach(x=>{
    x.checked=visualSettings.nav[x.dataset.nav]!==false;
  });

  $('admCategories').value=(window.mahdiyarCategories||categories).join('\n');
  $('admOwnerPhone').value=visualSettings.ownerPhone||'';

  const c=getCloudConfig();
  $('cloudUrl').value=c.url||'';
  $('cloudAnon').value=c.anon||'';

  await refreshSessionHistory();
};

window.openAdmin=function(){
  if(currentRole!=='مدیریت'){
    return alert('فقط مدیر کل به پنل مدیریت دسترسی دارد.');
  }
  $('adminPassword').value='';
  $('adminLockError').textContent='';
  $('adminLock').classList.remove('hidden');
};

window.addEventListener('online',()=>{
  if(cloudUser) persist().catch(console.warn);
  refreshMessages();
});

initCloud();
