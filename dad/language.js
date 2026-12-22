'use strict';

const languageLinks = Array.from(document.querySelectorAll('[data-language]'));
const pageLanguage = document.documentElement.lang;
const languageKey = 'dad-language';
const countryLanguageKey = 'dad-country-language';
const requestedLanguage = new URLSearchParams(location.search).get('lang');

function readPreference(storage, key) {
  try {
    return window[storage].getItem(key);
  } catch {
    return null;
  }
}

function savePreference(storage, key, value) {
  try {
    window[storage].setItem(key, value);
  } catch {
    // The language selector still works when browser storage is unavailable.
  }
}

function keepSectionInLanguageLinks() {
  for (const link of languageLinks) {
    const address = new URL(link.href);
    address.hash = location.hash;
    link.href = address.href;
  }
}

function changeLanguage(language) {
  const link = languageLinks.find(option => option.dataset.language === language);
  if (!link || language === pageLanguage) return;
  const address = new URL(link.href);
  address.search = location.search;
  address.hash = location.hash;
  location.replace(address);
}

async function selectLanguage() {
  if (languageLinks.some(link => link.dataset.language === requestedLanguage)) {
    savePreference('localStorage', languageKey, requestedLanguage);
    changeLanguage(requestedLanguage);
    return;
  }
  // A direct link to the Thai edition always opens in Thai.
  if (pageLanguage === 'th') return;

  const preferred = readPreference('localStorage', languageKey);
  if (preferred) {
    changeLanguage(preferred);
    return;
  }

  const cached = readPreference('sessionStorage', countryLanguageKey);
  if (cached) {
    changeLanguage(cached);
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1800);
  try {
    // Cloudflare serves this endpoint on jamorn.me. Use only its country code.
    const response = await fetch('/cdn-cgi/trace', {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok) return;
    const country = (await response.text()).match(/^loc=([A-Z]{2})\s*$/m)?.[1];
    if (!country) return;
    const language = country === 'TH' || country === 'SG' ? 'th' : 'en';
    savePreference('sessionStorage', countryLanguageKey, language);
    changeLanguage(readPreference('localStorage', languageKey) || language);
  } catch {
    // Keep English if a country code cannot be determined.
  } finally {
    clearTimeout(timeout);
  }
}

keepSectionInLanguageLinks();
window.addEventListener('hashchange', keepSectionInLanguageLinks);
for (const link of languageLinks) {
  link.addEventListener('click', () => savePreference('localStorage', languageKey, link.dataset.language));
}
selectLanguage();
