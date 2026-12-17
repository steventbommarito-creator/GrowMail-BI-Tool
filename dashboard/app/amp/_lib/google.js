// Loads Google Maps once. The map and the address suggestions share it.
let googleReady;
export function loadGoogle(key) {
  googleReady ??= new Promise((resolve, reject) => {
    window.__ampGoogleReady = () => resolve(window.google.maps);
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=quarterly&loading=async&callback=__ampGoogleReady`;
    s.async = true;
    s.onerror = () => reject(new Error('Google Maps did not load'));
    document.head.append(s);
    setTimeout(() => reject(new Error('Google Maps timed out')), 12000);
  });
  return googleReady;
}
