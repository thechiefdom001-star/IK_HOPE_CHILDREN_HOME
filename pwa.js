(function () {
  const installButtons = document.querySelectorAll('[data-pwa-button]');
  const manifestLink = document.querySelector('link[rel="manifest"]');
  let dynamicManifestUrl = null;
  let installPrompt = null;

  function escapeXml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function svgIconDataUrl(mark) {
    const text = escapeXml(String(mark || '♥').slice(0, 3));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#0d9488"/><text x="256" y="330" text-anchor="middle" font-family="Arial,sans-serif" font-size="240" fill="#fff">${text}</text></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }

  function pngIconDataUrl(mark) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    if (!context) return svgIconDataUrl(mark);
    context.fillStyle = '#0d9488';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffffff';
    context.font = '240px sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(mark || '♥').slice(0, 3), 256, 256, 420);
    return canvas.toDataURL('image/png');
  }

  function updateBranding(profile) {
    const savedProfile = profile || {};
    const logo = String(savedProfile.logo || '♥');
    const name = String(savedProfile.name || 'OrphanCare Children Home');
    const remoteLogo = /^https?:\/\//i.test(logo);
    const iconUrl = remoteLogo ? logo : pngIconDataUrl(logo);

    document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(function (link) {
      link.href = iconUrl;
      if (!remoteLogo) link.type = 'image/png';
      else link.removeAttribute('type');
    });

    if (manifestLink && window.Blob && window.URL && URL.createObjectURL) {
      const appRoot = new URL('./', window.location.href).href;
      const manifest = {
        id: appRoot,
        name: name,
        short_name: name.slice(0, 18),
        description: 'Children home management for care, schooling, health, and donations.',
        start_url: appRoot,
        scope: appRoot,
        display: 'standalone',
        background_color: '#090d16',
        theme_color: '#0d9488',
        orientation: 'any',
        icons: [{
          src: iconUrl,
          sizes: remoteLogo ? 'any' : '512x512',
          type: remoteLogo ? undefined : 'image/png',
          purpose: 'any maskable'
        }]
      };
      const manifestBlob = new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' });
      const nextManifestUrl = URL.createObjectURL(manifestBlob);
      manifestLink.href = nextManifestUrl;
      if (dynamicManifestUrl) {
        const previousManifestUrl = dynamicManifestUrl;
        window.setTimeout(function () {
          URL.revokeObjectURL(previousManifestUrl);
        }, 60000);
      }
      dynamicManifestUrl = nextManifestUrl;
    }
  }

  window.updatePwaBranding = updateBranding;

  try {
    const savedProfile = JSON.parse(localStorage.getItem('oms_print_profile') || '{}');
    updateBranding(savedProfile);
  } catch (error) {
    console.warn('Unable to load saved PWA branding:', error);
    updateBranding(null);
  }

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
