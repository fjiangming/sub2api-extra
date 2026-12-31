'use strict';

const protectedFields = /^(?:api.?key|user.?key|key.?cipher|key.?fingerprint|key.?context|.*headers?|authorization|cookie|set.cookie|password|secret|access.?token|refresh.?token|session.?token|base.?url|target.?url|url|run.?id|task.?id|report.?url|ip|client.?ip|remote.?ip|source.?ip|started.?by.?ip|.*ip.?address|email)$/i;
const fingerprintComparisonVersion = 2;

function fingerprintComparison(analysis, requestedModel) {
  const name = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
  // Build aliases from reference version numbers; retain sizes, dates and other suffixes.
  const versionAlias = value => name(value).replace(/(\d)\.(?=\d+(?:[.-]|$))/g, '$1-');
  const combinedNames = candidate => {
    const label = name(candidate.display_name);
    if (!label.includes('/')) return [];
    const parts = label.split('/').map(name);
    const family = /^([a-z][a-z0-9]*)-/.exec(name(candidate.model))?.[1];
    if (!family || parts.some(part => !part) || !parts.some(part => part.startsWith(`${family}-`))) return [];
    // Only restore a shared family prefix for numeric shorthand explicitly listed by the reference.
    return parts.map(part => /^\d/.test(part) ? `${family}-${part}` : part);
  };
  const requested = name(requestedModel);
  const prediction = name(analysis?.prediction);
  let verdictKey = analysis?.decision || 'unscorable';
  let method = 'unavailable';
  let combinedCandidate = false;
  if (verdictKey === 'scored' && requested && prediction) {
    const candidates = (Array.isArray(analysis.results) ? analysis.results : []).filter(item => name(item?.model));
    if (!candidates.some(item => name(item.model) === prediction)) candidates.push({ model: analysis.prediction, display_name: analysis.prediction_name });
    const exact = candidates.filter(item => name(item.model) === requested);
    const named = candidates.filter(item => name(item.display_name) === requested);
    const aliased = candidates.filter(item => [item.model, item.display_name].some(value => versionAlias(value) === requested));
    const combined = candidates.filter(item => combinedNames(item).some(value => value === requested || versionAlias(value) === requested));
    const matches = exact.length ? exact : named.length ? named : [...aliased, ...combined];
    const ids = new Set(matches.map(item => name(item.model)));
    if (ids.size > 1) method = 'ambiguous';
    else if (ids.has(prediction)) {
      verdictKey = 'candidate_match';
      method = exact.length ? 'exact_id' : named.length ? 'reference_name' : aliased.some(item => name(item.model) === prediction) ? 'version_separator' : 'combined_reference';
    } else { verdictKey = 'candidate_differs'; method = 'different'; }
    combinedCandidate = combinedNames(candidates.find(item => name(item.model) === prediction)).length > 1;
  }
  return { verdictKey, comparison: { version: fingerprintComparisonVersion, method, ...(combinedCandidate ? { combined_candidate: true } : {}) } };
}

function interruptedRound(round) {
  const { analysis, samples } = round;
  if (!Array.isArray(samples) || samples.length !== 3) return false;
  if (analysis && !['partial', 'unscorable'].includes(analysis.decision)) return false;
  // Only skip a round when transport failures account for every missing SDK output.
  const failed = samples.filter(sample => sample?.state === 'failed').length;
  if (!failed || failed + (analysis?.used_outputs ?? 0) !== 3) return false;
  return samples.every((sample, index) => {
    const diagnostic = analysis?.diagnostics?.[index];
    if (sample?.state !== 'failed') return ['complete', 'truncated'].includes(sample?.state) && diagnostic?.accepted !== false;
    return diagnostic?.accepted !== true && /^(?:Upstream error: |Responses request did not complete: )?Upstream (?:HTTP\/2 stream failed|response stream timed out)\.?$/i.test(sample.error);
  });
}

function fingerprintFallback(response, model) {
  const { rounds, parameters } = response || {};
  if (parameters?.strict !== false || parameters.count !== 3 || !Array.isArray(rounds)
    || rounds.length !== parameters.rounds || rounds.length < 2 || !rounds.every((round, i) => round?.round === i + 1)) return null;
  let index = rounds.length - 1;
  while (index > 0 && interruptedRound(rounds[index])) index--;
  const { round, analysis } = rounds[index];
  if (index === rounds.length - 1 || analysis?.decision !== 'scored' || analysis.used_outputs !== 3
    || !analysis.prediction || !Array.isArray(analysis.results) || !analysis.results.length) return null;
  const lastUsed = rounds.at(-1).analysis?.used_outputs ?? 0;
  return {
    fields: { summary_round: round, analysis, ...fingerprintComparison(analysis, model) },
    reason: `${rounds.length} 轮指纹检测 · 末轮上游流中断，有效样本 ${lastUsed}/3 · 采用第 ${round} 轮完整评分`
  };
}

// Older runs stored the last round as the summary. Project their retained evidence without rewriting it.
function modelResultView(row, response, { includeProvenance = false } = {}) {
  const summary = modelRunSummary(row, includeProvenance);
  if (row.channel === 'fingerpoint' && row.status === 'completed' && ['partial', 'unscorable'].includes(row.conclusion)
    && response?.status === 'done' && response.summary_round == null) {
    const fallback = fingerprintFallback(response, row.model);
    if (fallback) {
      response = { ...response, ...fallback.fields };
      Object.assign(summary, { conclusion: response.verdictKey, item_count: response.analysis.results.length, reason: fallback.reason });
    }
  }
  return { summary, response };
}

function sanitizeModelResponse(value, secrets = [], depth = 0) {
  if (depth > 64) throw new Error('MODEL_RESPONSE_INVALID');
  if (typeof value === 'string') {
    let result = value;
    for (const secret of secrets) if (secret) result = result.split(secret).join('[已隐藏]');
    return result.replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [已隐藏]')
      .replace(/\b(?:sk-|cct-|sess-)[a-zA-Z0-9_-]+/g, '[已隐藏]')
      .replace(/https?:\/\/[^\s<>"']+/gi, '[地址已隐藏]')
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP 已隐藏]')
      .replace(/[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g, '[邮箱已隐藏]');
  }
  if (Array.isArray(value)) return value.map(item => sanitizeModelResponse(item, secrets, depth + 1));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, protectedFields.test(key) ? '[已隐藏]' : sanitizeModelResponse(item, secrets, depth + 1)]));
}

function modelConclusion(channel, response, status) {
  if (status === 'queued') return 'queued';
  if (status === 'running') return 'running';
  if (status !== 'completed') return 'error';
  const value = channel === 'bazaarlink'
    ? response?.identityAssessment?.verdict?.status || response?.identityAssessment?.status
    : channel === 'fingerpoint' ? response?.verdictKey || response?.analysis?.decision : response?.verdictKey;
  return typeof value === 'string' && /^[a-zA-Z0-9_.:-]{1,100}$/.test(value) ? value : 'unconfirmed';
}

function modelRunSummary(row, includeProvenance = false) {
  if (!row) return null;
  const summary = {
    id: row.id, group_id: row.group_id, channel: row.channel, status: row.status,
    model: row.model, conclusion: row.conclusion || row.status, total: row.total ?? null,
    item_count: row.item_count ?? 0, started: (row.started_at || row.created_at) / 1000,
    finished: row.finished_at == null ? null : row.finished_at / 1000,
    duration_ms: row.duration_ms ?? null, trigger_type: row.trigger_type,
    progress: row.progress ?? null, reason: row.reason || '', has_response: Boolean(row.has_response ?? row.response_json)
  };
  if (includeProvenance) {
    try {
      const account = row.account_json ? JSON.parse(row.account_json) : null;
      summary.account = account && Object.values(account).some(Boolean) ? account : null;
    } catch { summary.account = null; }
  }
  return summary;
}

module.exports = { fingerprintComparison, fingerprintComparisonVersion, fingerprintFallback, modelConclusion, modelResultView, modelRunSummary, sanitizeModelResponse };
