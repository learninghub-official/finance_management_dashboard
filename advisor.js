/* advisor.js : on-click AI advisor, local BM25/keyword retrieval over notes, response cache. Needs: store, render, toast, esc, Overview, Settings. */
const Advisor = (() => {
  const SYS = 'You are a concise personal finance advisor (educational guidance only, Indian Rupee context). Use the provided JSON metrics and rulebook excerpts. Give direct, actionable bullet points under 180 words. Never invent numbers.';
  let busy = false, lastAns = '';

  const today = () => new Date().toLocaleDateString('en-CA');
  const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };

  /* Local keyword retrieval over user notes (~250-char chunks, top 3 matches, zero external vector DB) */
  function retrieveNotes(notes, query) {
    if (!notes || !notes.trim()) return [];
    const terms = [...new Set(query.toLowerCase().split(/\W+/).filter((w) => w.length > 2))];
    if (!terms.length) return [];
    const chunks = notes.match(/[\s\S]{1,260}(?:\n|$)/g) || [];
    return chunks
      .map((text) => ({ text: text.trim(), score: terms.reduce((n, t) => n + (text.toLowerCase().includes(t) ? 1 : 0), 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((x) => x.text);
  }

  /* Compact aggregate snapshot only — no raw ledger rows or chat history */
  function snapshot(extra = {}) {
    const s = store.get(), st = Overview.stats(), r = s.rules, surplus = st.income - st.expense;
    return {
      income: Math.round(st.income),
      expenses: Math.round(st.expense),
      essentials: Math.round(st.essentials),
      surplus: Math.round(surplus),
      liquid: Math.round(st.liquid),
      net_worth: Math.round(st.netWorth),
      efund_months: +FinanceEngine.efundMonths(st.liquid, st.essentials).toFixed(1),
      efund_target: r.efund_months,
      rent_pct: Math.round(FinanceEngine.rentRatio(s.profile.rent, s.profile.net_income) * 100),
      emi_pct: Math.round(FinanceEngine.emiRatio(st.emiTotal, s.profile.net_income) * 100),
      goals: s.goals.slice(0, 4).map((g) => ({ name: g.name, kind: g.kind, target: g.target, saved: g.saved, due: g.due, priority: g.priority })),
      ...extra,
    };
  }

  async function callProvider(provider, key, prompt) {
    if (provider === 'gemini') {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: SYS }] }, contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 320, temperature: 0.3 } }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error?.message || 'Gemini API error');
      return { text: d.candidates?.[0]?.content?.parts?.[0]?.text || '', tokens: d.usageMetadata?.totalTokenCount || Math.ceil((prompt.length + 600) / 4) };
    }
    if (provider === 'groq') {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: 'llama-3.3-70b-versatile', messages: [{ role: 'system', content: SYS }, { role: 'user', content: prompt }], max_tokens: 320, temperature: 0.3 }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error?.message || 'Groq API error');
      return { text: d.choices?.[0]?.message?.content || '', tokens: d.usage?.total_tokens || Math.ceil((prompt.length + 600) / 4) };
    }
    throw new Error('Select Gemini or Groq in Settings');
  }

  async function ask(question, extra = {}) {
    const s = store.get(), ai = s.ai || {}, key = Settings.getKey();
    if (!ai.enabled) return toast('Enable AI advisor in Settings first');
    if (!key) return toast('Add your API key in Settings first');
    const q = (question || '').trim();
    if (!q) return toast('Enter a question first');

    const snap = snapshot(extra);
    const notes = ai.rag ? retrieveNotes(s.notes, q) : [];
    const payload = JSON.stringify({ q, state: snap, ...(notes.length ? { rulebook: notes } : {}) });
    const k = hash(payload);

    if (ai.cache?.[k]) { lastAns = ai.cache[k] + '\n\n_(Cached — 0 tokens used)_'; render(); return; }

    const u = ai.usage?.date === today() ? ai.usage : { date: today(), calls: 0, tokens: 0 };
    if (u.calls >= (ai.daily_cap || 5)) return toast(`Daily cap (${ai.daily_cap}) reached`);

    busy = true; render();
    try {
      const out = await callProvider(ai.provider || 'gemini', key, payload);
      lastAns = out.text.trim();
      store.set((st) => {
        st.ai.cache = st.ai.cache || {};
        st.ai.cache[k] = lastAns;
        st.ai.usage = { date: today(), calls: u.calls + 1, tokens: u.tokens + out.tokens };
      });
    } catch (err) {
      toast(err.message || 'AI request failed');
    } finally {
      busy = false; render();
    }
  }

  function box(defaultQ = '') {
    const ai = store.get().ai || {};
    if (!ai.enabled) return '<p class="sub">AI advisor is off. Enable it in <a href="#/settings">Settings</a> for on-click explanations.</p>';
    return `<div class="sec"><h3>Ask AI Advisor</h3>
      <div class="rowg">
        <label class="fld">Question<input id="ai-q" type="text" placeholder="e.g., How should I split my surplus this month?" value="${esc(defaultQ)}"></label>
        <button class="primary" data-aiask="1" ${busy ? 'disabled' : ''}>${busy ? 'Thinking...' : 'Ask Advisor'}</button>
      </div>
      ${lastAns ? `<div class="box" style="color:var(--ink);white-space:pre-wrap;margin-top:10px">${esc(lastAns)}</div>` : ''}</div>`;
  }

  document.addEventListener('click', (e) => {
    if (e.target.dataset?.aiask) ask(document.getElementById('ai-q')?.value);
  });

  return { ask, box };
})();