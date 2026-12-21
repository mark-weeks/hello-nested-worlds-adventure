(() => {
  const $ = id => document.getElementById(id);
  const disclosure = $('chat-recording-terms');
  const retry = $('retry');
  const {normalizeMetadata, chatTerms} = globalThis.EnfoldedReporting;

  async function loadTerms() {
    retry.hidden = true;
    disclosure.textContent = 'Loading recording terms…';
    try {
      // The community policy also applies to worlds without a study notice.
      const response = await fetch('/community', {cache: 'no-store', signal: AbortSignal.timeout(15000)});
      if (!response.ok) throw new Error();
      const policy = normalizeMetadata(await response.json());
      if (!policy.revision) throw new Error();
      disclosure.textContent = chatTerms(policy) || policy.chat.notice;
      $('report-terms').textContent = policy.reports.notice;
      $('backups').textContent = policy.backup_notice;
      $('reports').hidden = false;
    } catch {
      disclosure.textContent = 'Recording terms could not be reached. Try loading them again.';
      retry.hidden = false;
    }
  }

  retry.onclick = loadTerms;
  loadTerms();
})();
