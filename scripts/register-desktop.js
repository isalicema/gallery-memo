if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register(new URL('./pwa-sw.js', import.meta.url), { updateViaCache: 'none' })
    .catch((error) => console.error('无法准备离线使用', error));
}
