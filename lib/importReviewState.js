// Local review choices and display history. GPL-2.0; added 2026-12-08.
// No email body, attachment payload, credentials or API errors are persisted here.
const KEY = "odooifyReviewState";
export async function emailSignature(email) {
  const value = JSON.stringify([email.messageId,email.subject,email.from,email.date,email.to,email.cc,email.html,
    email.attachments.map(f => [f.name,f.type,f.size,f.contentId,f.base64])]);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
  return Array.from(bytes,b => b.toString(16).padStart(2,"0")).join("");
}
export function attachmentIndices(value, count) {
  if (!Array.isArray(value) || value.some(i => !Number.isSafeInteger(i) || i < 0 || i >= count) || new Set(value).size !== value.length) throw new Error("Invalid attachment selection. Open the review again.");
  return [...value].sort((a,b) => a-b);
}
const cleanText = value => typeof value === "string" ? value.slice(0,500) : "";
const messageKey = session => JSON.stringify([session.scope,session.email.messageId]);
const attemptKey = session => JSON.stringify([session.scope,session.email.messageId,session.mode === "existing" ? session.target?.model : "new",session.mode === "existing" ? session.target?.id : 0]);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
export function createImportReviewState(storage) {
  let queue = Promise.resolve();
  function change(work) {
    const next = queue.then(async () => {
      const raw = (await storage.get(KEY))[KEY] || {};
      const state = {drafts:raw.drafts || {},attempts:raw.attempts || {},accounts:raw.accounts || {}};
      const result = await work(state);
      await storage.set({[KEY]:state});
      return result;
    });
    queue = next.catch(() => {});
    return next;
  }
  function matchingAttempt(state, session) {
    return Object.values(state.attempts).find(entry => entry.messageKey === messageKey(session));
  }
  function view(state,session) {
    const attempt = matchingAttempt(state,session);
    if (attempt && attempt.signature !== session.signature) throw new Error("The email or attachment content changed after an unfinished import. Review that import in Odoo before continuing.");
    const draft = state.drafts[messageKey(session)];
    const entry = attempt || (draft?.signature === session.signature ? draft : null);
    const account = state.accounts[session.scope] || {};
    return {selectedAttachments:entry?.selectedAttachments ?? null,checkedAttachments:entry?.checkedAttachments ?? null,
      removeAttachments:entry?.removeAttachments ?? null,selectionLocked:!!attempt,
      selectionNotice:attempt ? "Attachment choices are preserved for this unfinished import. Reconcile it before changing the files." : "",
      selectionMode:attempt ? (JSON.parse(attempt.key)[2] === "new" ? "new" : "existing") : null,
      targetUrl:entry?.targetUrl || "",recentTargets:account.recentTargets || [],history:account.history || []};
  }
  function choice(session,input) {
    const selectedAttachments = attachmentIndices(input.selectedAttachments,session.email.attachments.length);
    const checkedAttachments = attachmentIndices(input.checkedAttachments ?? selectedAttachments,session.email.attachments.length);
    const removeAttachments = input.removeAttachments === true;
    if (!same(selectedAttachments,removeAttachments ? [] : checkedAttachments)) throw new Error("Attachment choices changed. Review the selection again.");
    return {signature:session.signature,selectedAttachments,checkedAttachments,removeAttachments,targetUrl:session.targetUrl || "",at:Date.now()};
  }
  function pruneDrafts(state) {
    // Unfinished attempts remain durable in state.attempts even if their draft ages out.
    for (const [key] of Object.entries(state.drafts).sort((a,b) => b[1].at-a[1].at).slice(100)) delete state.drafts[key];
  }
  return {
    view: session => change(state => view(state,session)),
    checkTarget: session => change(state => {
      const attempt=matchingAttempt(state,session);
      if (attempt && attempt.key !== attemptKey(session)) throw new Error("This email has an unfinished import to another destination. Restore that destination to reconcile it before choosing a different record.");
      return view(state,session);
    }),
    save: (session,input) => change(state => {
      const entry = choice(session,input), attempt = matchingAttempt(state,session);
      if (attempt && (attempt.signature !== entry.signature || !same(attempt.selectedAttachments,entry.selectedAttachments))) throw new Error("Attachment choices are locked for the unfinished import. Reconcile it before changing the files.");
      state.drafts[messageKey(session)] = attempt || entry;
      // Bound disposable drafts; unfinished attempts have their own durable entries.
      pruneDrafts(state);
      return view(state,session);
    }),
    begin: (session,input) => change(state => {
      const entry = choice(session,input), attempt = matchingAttempt(state,session);
      if (attempt && (attempt.signature !== entry.signature || attempt.key !== attemptKey(session) || !same(attempt.selectedAttachments,entry.selectedAttachments))) throw new Error("Restore the destination and attachment choices of the unfinished import before continuing.");
      const saved = attempt || {...entry,key:attemptKey(session),messageKey:messageKey(session)};
      state.attempts[saved.key] = saved;
      state.drafts[messageKey(session)] = saved;
      pruneDrafts(state);
      return view(state,session);
    }),
    finish: (session,{keepLocked=false,outcome,target,url="",subject=session.email.subject}={}) => change(state => {
      if (!keepLocked) delete state.attempts[attemptKey(session)];
      const account = state.accounts[session.scope] ||= {recentTargets:[],history:[]};
      if (outcome) account.history = [{subject:cleanText(subject),destination:cleanText(target ? `${target.kind}: ${target.name}` : "New opportunity"),url,at:new Date().toISOString(),outcome},...(account.history || [])].slice(0,50);
      if (target && outcome !== "Needs review") account.recentTargets = [{model:target.model,id:target.id,kind:cleanText(target.kind),name:cleanText(target.name),url},...(account.recentTargets || []).filter(t => t.model !== target.model || t.id !== target.id)].slice(0,10);
      return view(state,session);
    }),
    clearHistory: session => change(state => { (state.accounts[session.scope] ||= {}).history=[];return view(state,session); }),
  };
}
