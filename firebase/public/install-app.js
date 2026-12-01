(() => {
  const panel = document.getElementById('app-install');
  const button = document.getElementById('install-app-button');
  const help = document.getElementById('install-app-help');
  const standalone = matchMedia('(display-mode: standalone)');
  const android = /Android/i.test(navigator.userAgent);
  const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let installPrompt;

  if (standalone.matches || navigator.standalone) return;
  panel.hidden = false;

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    help.hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    installPrompt = undefined;
    panel.open = false;
    panel.hidden = true;
  });

  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panel.open) {
      panel.open = false;
      panel.querySelector('summary').focus();
    }
  });

  button.addEventListener('click', async () => {
    if (installPrompt) {
      const prompt = installPrompt;
      installPrompt = undefined;
      try {
        const { outcome } = await prompt.prompt();
        if (outcome === 'accepted') panel.open = false;
        return;
      } catch {
        // Offer the browser menu if the native prompt is unavailable.
      }
    }

    if (appleMobile) {
      help.textContent = 'No Safari, toque em Compartilhar e depois em “Adicionar à Tela de Início”.';
    } else if (android) {
      help.textContent = 'No Chrome, toque nos três pontos e escolha “Adicionar à tela inicial” e depois “Instalar”, se aparecer.';
    } else {
      help.textContent = 'No Chrome ou Edge, abra o menu do navegador e procure “Instalar” ou “Apps”.';
    }
    help.hidden = false;
  });
})();
