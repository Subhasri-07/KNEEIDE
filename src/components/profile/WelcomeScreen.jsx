import React, { useMemo } from 'react';
import { createTranslator } from '../../core/i18n/translations.js';

function getGreetingKey(hour) {
  if (hour >= 5 && hour < 12) return 'goodMorning';
  if (hour >= 12 && hour < 17) return 'goodAfternoon';
  return 'goodEvening';
}

function SmilingSunIcon() {
  return (
    <svg width="46" height="46" viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <g stroke="#FBBF24" strokeWidth="4" strokeLinecap="round">
        <line x1="32" y1="4" x2="32" y2="12" />
        <line x1="32" y1="52" x2="32" y2="60" />
        <line x1="4" y1="32" x2="12" y2="32" />
        <line x1="52" y1="32" x2="60" y2="32" />
        <line x1="12.2" y1="12.2" x2="17.8" y2="17.8" />
        <line x1="46.2" y1="46.2" x2="51.8" y2="51.8" />
        <line x1="51.8" y1="12.2" x2="46.2" y2="17.8" />
        <line x1="17.8" y1="46.2" x2="12.2" y2="51.8" />
      </g>
      <circle cx="32" cy="32" r="15" fill="#FBBF24" />
      <circle cx="26.5" cy="29" r="2" fill="#0E1A2B" />
      <circle cx="37.5" cy="29" r="2" fill="#0E1A2B" />
      <path
        d="M25.5 35.5C27.2 38.5 36.8 38.5 38.5 35.5"
        stroke="#0E1A2B"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function WelcomeScreen({ language = 'en', onBegin }) {
  const t = useMemo(() => createTranslator(language), [language]);
  const greetingKey = getGreetingKey(new Date().getHours());

  return (
    <button
      type="button"
      className="welcome-screen"
      onClick={onBegin}
      aria-label={`${t(greetingKey)} ${t('welcomeSubtitle')} ${t('tapToBegin')}`}
    >
      <div className="welcome-sun-wrap">
        <SmilingSunIcon />
      </div>
      <h1 className="welcome-greeting">{t(greetingKey)}</h1>
      <p className="welcome-sub">{t('welcomeSubtitle')}</p>
      <span className="welcome-tap-pill">{t('tapToBegin')}</span>
    </button>
  );
}
