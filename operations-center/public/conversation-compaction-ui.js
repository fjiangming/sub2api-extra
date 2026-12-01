(function (root) {
  'use strict';
  function create({api,escapeHtml:esc,icon,refreshIcons,isActive,onChanged}) {
    let state = null, busy = false, timer = null, controller = null, epoch = 0, error = '';
    const size = value => value >= 1024 ** 3 ? (value / 1024 ** 3).toFixed(2) + ' GiB' : (value / 1024 ** 2).toFixed(1) + ' MiB';
    const blocks = {saving_enabled:'保存已开启',push_enabled:'推送已开启',processing_pending:'仍有待检查日志',push_pending:'仍有推送任务',
      cleanup_pending:'仍有待清理日志',history_pending:'历史维护正在进行',readers_active:'正文正在读取',foreground_busy:'归档后台正在工作',
      no_reclaimable:'没有足够的可回收空间',disk_reserve:'磁盘临时空间不足'};
    const names = {running:'数据库压缩中',done:'数据库压缩完成',cancelled:'数据库压缩已停止',failed:'数据库压缩失败',interrupted:'上次压缩已中断'};
    const phases = {waiting:'等待在途操作结束',compacting:'重写数据库',checking:'校验数据库'};
    const errors = {COMPACTION_INTERRUPTED:'服务重启中断了上次维护，请核对空间后重新启动',COMPACTION_CONDITIONS_CHANGED:'保存策略或后台任务已变化，未执行压缩',
      COMPACTION_BUSY:'归档写入繁忙，压缩未完成',COMPACTION_READERS:'存在数据库读取，未开始压缩',COMPACTION_INTEGRITY:'数据库完整性校验未通过',
      COMPACTION_DISK_FULL:'磁盘空间不足，压缩已停止',COMPACTION_TIMEOUT:'维护达到时间上限，压缩已停止',COMPACTION_WORKER_UNAVAILABLE:'压缩进程不可用',COMPACTION_FAILED:'压缩未完成，请检查存储状态'};
    function render() {
      const host = document.getElementById('cl-compaction'); if (!host || !isActive()) return;
      const job = state?.job, active = state?.active;
      host.innerHTML = `<div class="cl-section-heading"><h2>归档数据库空间回收</h2><button type="button" class="button secondary" data-compact-start ${busy || active || !state || state.blocked ? 'disabled' : ''} title="压缩归档数据库">${icon('hard-drive')}压缩归档数据库</button><button type="button" class="icon-button" data-compact-refresh title="刷新空间状态" aria-label="刷新空间状态">${icon('refresh-cw')}</button></div><div class="cl-cleanup-actions">${active ? `<button type="button" class="button secondary" data-compact-stop ${busy ? 'disabled' : ''}>${icon('square')}停止压缩</button>` : ''}</div><p class="cl-muted" role="status">${state ? `可复用 ${size(state.storage.reusableBytes)} · 临时空间估算 ${size(state.temporaryBytes)}${state.blocked && !active ? ' · ' + esc(blocks[state.blocked] || '暂不可压缩') : ''}` : '正在读取空间状态'}</p>${job ? `<p class="cl-muted" role="status">${esc(names[job.status] || job.status)}${active ? ' · ' + esc(phases[state.phase] || '维护中') : job.after_bytes ? ` · 已释放 ${size(Math.max(0,job.before_bytes-job.after_bytes))}` : ' · 释放量未确认'}${job.error_code ? ' · ' + esc(errors[job.error_code] || '维护未完成') : ''}</p>` : ''}${error ? `<p class="cl-notice amber" role="alert">${esc(error)}</p>` : ''}`;
      refreshIcons();
    }
    function showError(value) {
      if (value.name === 'AbortError' || !isActive()) return;
      error = value.message; render();
      clearTimeout(timer); timer = setTimeout(() => refresh().catch(showError),5000);
    }
    async function refresh() {
      if (!isActive()) return;
      const current = epoch; controller?.abort(); clearTimeout(timer); controller = new AbortController();
      const value = await api('/api/conversation-logs/compaction',{signal:controller.signal});
      if (current !== epoch || !isActive()) return;
      const finished = state?.active && !value.active;
      state = value; error = ''; render();
      if (value.active || ['foreground_busy','readers_active'].includes(value.blocked)) timer = setTimeout(() => refresh().catch(showError),2000);
      if (finished) onChanged();
    }
    async function command(stop) {
      if (busy || !state) return;
      if (!stop && !root.confirm('压缩归档数据库会持续占用 CPU、磁盘 I/O 和临时空间，并暂时锁住归档写入。\n\n不会删除现有日志、送达凭证、防重记录、保存策略或密钥；不重启主站，不会自动开启保存或推送。\n\n是否现在执行？')) return;
      const current = epoch; busy = true; error = ''; render();
      try {
        const value = await api('/api/conversation-logs/compaction'+(stop ? '/'+state.job.id+'/cancel' : ''),{
          method:'POST',body:JSON.stringify(stop ? {} : {policy_version:state.policyVersion,acknowledgeImpact:true})
        });
        if (current !== epoch || !isActive()) return;
        state = value; render(); await refresh();
      } catch (value) { if (current === epoch) showError(value); }
      finally { if (current === epoch) { busy = false; render(); } }
    }
    async function load() {
      const host = document.getElementById('cl-compaction'); if (!host) return;
      host.onclick = event => {
        if (event.target.closest('[data-compact-start]:not(:disabled)')) command(false);
        if (event.target.closest('[data-compact-stop]:not(:disabled)')) command(true);
        if (event.target.closest('[data-compact-refresh]')) refresh().catch(showError);
      };
      render(); await refresh().catch(showError);
    }
    function leave() { ++epoch; clearTimeout(timer); controller?.abort(); state = null; busy = false; error = ''; }
    return {load,leave};
  }
  root.ConversationCompactionUi = {create};
})(window);
