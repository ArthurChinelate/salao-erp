/*
 * Widget de agendamento para o site do salão.
 *
 * Botão flutuante:
 *   <script src="https://SEU-APP.vercel.app/widget.js" data-salao="slug-do-salao" async></script>
 *
 * Embutido numa área da página:
 *   <div data-salao-widget="slug-do-salao" style="height:720px"></div>
 *   <script src="https://SEU-APP.vercel.app/widget.js" async></script>
 *
 * Opcional no <script>: data-texto="Agende agora", data-cor="#0f172a".
 */
(function () {
  var script = document.currentScript;
  if (!script) return;
  var origem = new URL(script.src).origin;
  var url = function (slug) { return origem + '/s/' + encodeURIComponent(slug) + '?origem=widget'; };
  var iframe = function (slug) {
    var f = document.createElement('iframe');
    f.src = url(slug);
    f.title = 'Agendamento online';
    f.loading = 'lazy';
    f.allow = 'clipboard-write';
    f.style.cssText = 'width:100%;height:100%;border:0;border-radius:12px;background:#fff';
    return f;
  };

  // Modo embutido.
  document.querySelectorAll('[data-salao-widget]').forEach(function (el) {
    if (el.getAttribute('data-montado')) return;
    el.setAttribute('data-montado', '1');
    if (!el.style.height) el.style.height = '720px';
    el.appendChild(iframe(el.getAttribute('data-salao-widget')));
  });

  // Modo botão flutuante.
  var slug = script.getAttribute('data-salao');
  if (!slug) return;
  var cor = script.getAttribute('data-cor') || '#0f172a';
  var botao = document.createElement('button');
  botao.type = 'button';
  botao.textContent = script.getAttribute('data-texto') || 'Agendar horário';
  botao.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000;padding:14px 20px;border:0;border-radius:999px;' +
    'background:' + cor + ';color:#fff;font:600 15px system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25);cursor:pointer';
  var fundo = null;
  var fechar = function () { if (fundo) { fundo.remove(); fundo = null; document.body.style.overflow = ''; } };
  botao.addEventListener('click', function () {
    fundo = document.createElement('div');
    fundo.style.cssText = 'position:fixed;inset:0;z-index:2147483001;background:rgba(15,23,42,.55);display:flex;align-items:center;justify-content:center;padding:12px';
    var caixa = document.createElement('div');
    caixa.style.cssText = 'position:relative;width:min(480px,100%);height:min(760px,100%)';
    var x = document.createElement('button');
    x.type = 'button';
    x.setAttribute('aria-label', 'Fechar');
    x.textContent = '×';
    x.style.cssText = 'position:absolute;top:-10px;right:-10px;width:32px;height:32px;border-radius:50%;border:0;background:#fff;font:600 20px system-ui;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)';
    x.addEventListener('click', fechar);
    fundo.addEventListener('click', function (e) { if (e.target === fundo) fechar(); });
    document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { fechar(); document.removeEventListener('keydown', esc); } });
    caixa.appendChild(iframe(slug));
    caixa.appendChild(x);
    fundo.appendChild(caixa);
    document.body.appendChild(fundo);
    document.body.style.overflow = 'hidden';
  });
  var montar = function () { document.body.appendChild(botao); };
  if (document.body) montar(); else document.addEventListener('DOMContentLoaded', montar);
})();
