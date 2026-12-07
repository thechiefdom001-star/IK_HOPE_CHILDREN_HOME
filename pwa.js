(function () {
  const installButtons = document.querySelectorAll('[data-pwa-button]');
  let installPrompt = null;

  function isInstalled() {
    return window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
  }

  function updateButtons() {
    const installed = isInstalled();

    installButtons.forEach(function (button) {
      button.textContent = installed ? 'Uninstall app' : 'Install app';
      button.setAttribute('aria-label', installed ? 'Uninstall OrphanCare app' : 'Install OrphanCare app');
    });
  }

  function showInstallInstructions() {
    const userAgent = navigator.userAgent;
    const isIOS = /iPhone|iPad|iPod/.test(userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/.test(userAgent);
    const installed = isInstalled();

    if (installed) {
      if (isIOS) {
        window.alert('To remove OrphanCare, touch and hold its Home Screen icon, then choose Remove App or Delete Bookmark.');
      } else if (isAndroid) {
        window.alert('To remove OrphanCare, touch and hold its app icon and choose Uninstall, or uninstall it from Android Settings > Apps.');
      } else if (/Macintosh|Mac OS X/.test(userAgent)) {
        window.alert('To remove OrphanCare, remove it from your Dock or Applications folder. In Chrome or Edge, you can also open the browser app management page and uninstall it there.');
      } else {
        window.alert('To remove OrphanCare, open your device Settings > Apps (or Installed apps), select OrphanCare, and choose Uninstall. You can also use the browser’s app management page.');
      }
      return;
    }

    if (isIOS) {
      window.alert('To install OrphanCare on iPhone or iPad, open this page in Safari, tap Share, then choose Add to Home Screen.');
    } else if (isAndroid) {
      window.alert('If the install prompt does not appear, open this page in Chrome, tap the menu (⋮), then choose Install app or Add to Home screen.');
    } else if (/Macintosh|Mac OS X/.test(userAgent) && /Safari/.test(userAgent) && !/Chrome|Chromium|Edg/.test(userAgent)) {
      window.alert('In Safari on Mac, choose File > Add to Dock to install OrphanCare.');
    } else {
      window.alert('Open this page in Chrome or Edge and choose Install OrphanCare from the address bar or browser menu.');
    }
  }

  installButtons.forEach(function (button) {
    button.addEventListener('click', async function () {
      if (isInstalled()) {
        showInstallInstructions();
        return;
      }

      if (!installPrompt) {
        showInstallInstructions();
        return;
      }

      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null;
    });
  });

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    installPrompt = event;
  });

  window.addEventListener('appinstalled', updateButtons);
  const displayModeQuery = window.matchMedia('(display-mode: standalone)');
  if (displayModeQuery.addEventListener) {
    displayModeQuery.addEventListener('change', updateButtons);
  } else {
    displayModeQuery.addListener(updateButtons);
  }
  updateButtons();

  if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./service-worker.js').catch(function (error) {
        console.error('OrphanCare service worker registration failed:', error);
      });
    });
  }
})();
