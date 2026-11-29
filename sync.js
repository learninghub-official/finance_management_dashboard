/* sync.js : optional Supabase auth & cloud sync for finance_state JSONB. Needs: store, render, toast, esc (globals). */
const Sync = (() => {
  const CFG_KEY = 'ledgerly_sync_cfg';
  let sb = null, user = null, status = 'Offline/Guest', detail = 'Local only', dirty = false, cloudAt = null;

  const getCfg = () => { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; } catch (e) { return {}; } };
  const setCfg = (c) => { try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); } catch (e) { toast('Could not save sync config'); } };
  const setSt = (s, d) => { status = s; if (d !== undefined) detail = d; render(); };

  async function client() {
    if (sb) return sb;
    const { url, key } = getCfg();
    if (!url || !key) return null;
    if (!window.supabase) {
      await new Promise((res) => {
        const sc = document.createElement('script');
        sc.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js';
        sc.onload = sc.onerror = res; document.head.appendChild(sc);
      });
    }
    if (window.supabase?.createClient) {
      sb = window.supabase.createClient(url, key);
      sb.auth.onAuthStateChange((_ev, sess) => {
        user = sess?.user || null;
        if (user) pull(true); else setSt('Offline/Guest', 'Signed out');
      });
    }
    return sb;
  }

  async function init() {
    const c = await client();
    if (!c) return;
    const { data } = await c.auth.getSession();
    user = data?.session?.user || null;
    if (user) await pull(true);
  }

  async function pull(quiet = false) {
    const c = await client();
    if (!c || !user) return setSt('Offline/Guest', 'Not signed in');
    setSt('Saving', 'Pulling...');
    const { data, error } = await c.from('user_finance_states').select('finance_state,updated_at').eq('user_id', user.id).maybeSingle();
    if (error) return setSt('Conflict/Error', error.message);
    if (!data?.finance_state) return setSt('Synced', quiet ? 'No cloud data yet' : 'Empty cloud row');
    if (dirty && cloudAt && data.updated_at !== cloudAt) return setSt('Conflict/Error', 'Cloud newer than local; Pull or Push');
    store.replace(data.finance_state);
    dirty = false; cloudAt = data.updated_at;
    setSt('Synced', 'Pulled ' + new Date().toLocaleTimeString());
  }

  async function push(force = false) {
    const c = await client();
    if (!c || !user) return setSt('Offline/Guest', 'Not signed in');
    setSt('Saving', 'Pushing...');
    if (!force && cloudAt) {
      const { data: cur } = await c.from('user_finance_states').select('updated_at').eq('user_id', user.id).maybeSingle();
      if (cur?.updated_at && cur.updated_at !== cloudAt) return setSt('Conflict/Error', 'Remote conflict; Pull or force Push');
    }
    const now = new Date().toISOString();
    const { data, error } = await c.from('user_finance_states')
      .upsert({ user_id: user.id, finance_state: store.get(), updated_at: now }, { onConflict: 'user_id' })
      .select('updated_at').single();
    if (error) return setSt('Conflict/Error', error.message);
    dirty = false; cloudAt = data?.updated_at || now;
    setSt('Synced', 'Saved ' + new Date().toLocaleTimeString());
  }

  function view() {
    const cfg = getCfg();
    return `<div class="sec"><h2>Account & cloud sync</h2>
      <p class="sub">Status: <b>${esc(status)}</b> (${esc(detail)})${user ? ` · ${esc(user.email)}` : ''}</p>
      <div class="rowg">
        <label class="fld">Supabase URL<input data-sy="url" value="${esc(cfg.url || '')}" placeholder="https://xyz.supabase.co"></label>
        <label class="fld">Supabase Anon Key<input data-sy="key" type="password" value="${esc(cfg.key || '')}"></label>
        <button data-sya="cfg">Save config</button>
      </div>
      ${!user ? `<div class="rowg">
        <label class="fld">Email<input id="sy-em" type="email" placeholder="you@example.com"></label>
        <button data-sya="magic">Send magic link</button>
        <button data-sya="google">Continue with Google</button>
      </div>` : `<div class="row">
        <button class="primary" data-sya="sync">Sync now</button>
        <button data-sya="import">Import local data to account</button>
        <button data-sya="pull">Pull</button>
        <button data-sya="push">Force push</button>
        <button data-sya="out">Continue as guest (Sign out)</button>
      </div>`}</div>`;
  }

  document.addEventListener('click', async (e) => {
    const a = e.target.dataset?.sya;
    if (!a) return;
    if (a === 'cfg') {
      setCfg({ url: document.querySelector('[data-sy=url]').value.trim(), key: document.querySelector('[data-sy=key]').value.trim() });
      sb = null; await init(); toast('Sync config saved');
    } else if (a === 'magic') {
      const c = await client(), email = document.getElementById('sy-em').value.trim();
      if (!c || !email) return toast('Enter Supabase config and email');
      const { error } = await c.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split('#')[0] } });
      toast(error ? error.message : 'Magic link sent');
    } else if (a === 'google') {
      const c = await client();
      if (!c) return toast('Save Supabase config first');
      await c.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.href.split('#')[0] } });
    } else if (a === 'sync') dirty ? push(false) : pull(false);
    else if (a === 'import') { if (confirm('Overwrite cloud state with current local data?')) push(true); }
    else if (a === 'pull') pull(false);
    else if (a === 'push') push(true);
    else if (a === 'out') { if (sb) await sb.auth.signOut(); user = null; dirty = false; setSt('Offline/Guest', 'Guest mode'); }
  });

  return { init, view, markDirty: () => { if (user) { dirty = true; setSt('Saving', 'Unsynced changes'); } } };
})();