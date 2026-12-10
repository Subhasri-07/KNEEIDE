import React, { useMemo, useRef, useState } from 'react';
import {
  BellRing,
  ChevronLeft,
  ChevronRight,
  Globe,
  HelpCircle,
  Lock,
  PlusCircle,
  Power,
  SlidersHorizontal,
  Wifi,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, createTranslator } from '../../core/i18n/translations.js';
import { formatKneeLabel } from '../../core/config/presets.js';

const AVATAR_COLORS = [
  '#0284c7', '#16a34a', '#dc2626', '#d97706', '#7c3aed',
  '#db2777', '#0891b2', '#65a30d', '#ea580c', '#6366f1',
];

function avatarColor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function isReminderDueNow(patient, todaySessionsCount) {
  if (!patient?.reminderTime || !/^\d{2}:\d{2}$/.test(patient.reminderTime)) return false;
  if (todaySessionsCount >= Number(patient.dailyGoal || 1)) return false;
  const now = new Date();
  const [hh, mm] = patient.reminderTime.split(':').map(Number);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  return nowMins >= hh * 60 + mm;
}

export default function ProfileSelectionScreen({
  patients,
  sessions = [],
  hasPin = false,
  lastProfileId = null,
  language = 'en',
  touchLargeMode = false,
  wifiPortalRunning = false,
  isBootstrapping = false,
  bootError = '',
  onSelectPatient,
  onAddProfile,
  onClinicianAccess,
  onCycleLanguage,
  onToggleLargeText,
  onOpenWifi,
  onOpenGuide,
  onQuitApp,
}) {
  const scrollRef = useRef(null);
  const t = useMemo(() => createTranslator(language), [language]);
  const langObj = SUPPORTED_LANGUAGES.find((l) => l.code === language) || SUPPORTED_LANGUAGES[0];

  const todayStr = new Date().toLocaleDateString('en-CA');
  const todayCountsByPatientId = useMemo(() => {
    const map = new Map();
    for (const s of sessions) {
      if (!s.startedAt) continue;
      if (new Date(s.startedAt).toLocaleDateString('en-CA') === todayStr) {
        const key = s.patientDbId ?? s.patientId;
        map.set(key, (map.get(key) || 0) + 1);
      }
    }
    return map;
  }, [sessions, todayStr]);

  const dueReminderNames = useMemo(
    () =>
      patients
        .filter((p) => isReminderDueNow(p, todayCountsByPatientId.get(p.id) || 0))
        .map((p) => p.name),
    [patients, todayCountsByPatientId]
  );

  function scrollBy(dx) {
    scrollRef.current?.scrollBy({ left: dx, behavior: 'smooth' });
  }

  return (
    <div className="profile-screen">
      {/* Header with quick accessibility pills */}
      <div className="profile-header">
        <span className="profile-header-title">{t('whoExercising')}</span>

        {onOpenWifi && (
          <button
            type="button"
            className={`header-icon-btn stacked ${wifiPortalRunning ? 'active' : ''}`}
            onClick={onOpenWifi}
            title="Connect ESP32 Wi-Fi or Watch Live on Phone / Laptop"
            aria-label="Open Wi-Fi and phone link"
          >
            <Wifi size={14} aria-hidden="true" />
            <span>Wi-Fi</span>
          </button>
        )}

        {onCycleLanguage && (
          <button
            type="button"
            className="header-icon-btn stacked"
            onClick={onCycleLanguage}
            title="Switch Language (English / Hindi / Tamil)"
            aria-label={`Switch language (current: ${langObj.label})`}
          >
            <Globe size={14} aria-hidden="true" />
            <span>{langObj.short}</span>
          </button>
        )}

        {onToggleLargeText && (
          <button
            type="button"
            className={`header-icon-btn stacked ${touchLargeMode ? 'active' : ''}`}
            onClick={onToggleLargeText}
            aria-pressed={touchLargeMode}
            title="Toggle Extra-Large Text & Buttons"
            aria-label="Toggle extra-large text"
          >
            <span style={{ fontSize: '12px', fontWeight: 800 }}>Aa</span>
            <span>{t('textSizeLbl')}</span>
          </button>
        )}

        {onOpenGuide && (
          <button
            type="button"
            className="header-icon-btn stacked"
            onClick={onOpenGuide}
            title="How to use cushion pad"
            aria-label="Open pad usage guide"
          >
            <HelpCircle size={14} aria-hidden="true" />
            <span>{t('helpGuideBtn')}</span>
          </button>
        )}

        {onQuitApp && (
          <button
            type="button"
            className="header-icon-btn stacked"
            onClick={() => onQuitApp?.()}
            title="Close application"
            aria-label="Exit application"
          >
            <Power size={14} aria-hidden="true" />
            <span>{t('powerLbl')}</span>
          </button>
        )}
      </div>

      {bootError && (
        <div className="error-banner" role="alert" style={{ margin: '6px 8px 0' }}>
          <span>{bootError}</span>
        </div>
      )}

      {dueReminderNames.length > 0 && !bootError && (
        <div
          style={{
            margin: '5px 8px 0',
            padding: '5px 10px',
            borderRadius: '6px',
            background: '#fef3c7',
            color: '#78350f',
            border: '1px solid #f59e0b',
            fontSize: 'var(--font-xs)',
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
          role="status"
        >
          <BellRing size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
          <span>Reminder due for: {dueReminderNames.join(', ')}</span>
        </div>
      )}

      {/* Horizontal household carousel with 44px touch arrow controls */}
      <div className="profile-carousel-wrap">
        {patients.length > 3 && (
          <button
            type="button"
            className="carousel-arrow-btn"
            aria-label="Scroll profiles left"
            onClick={() => scrollBy(-150)}
          >
            <ChevronLeft size={20} />
          </button>
        )}

        <div ref={scrollRef} className="profile-grid">
          {isBootstrapping ? (
            <div className="profile-empty">{t('loadingProfiles')}</div>
          ) : patients.length === 0 ? (
            <div className="profile-empty">{t('noProfilesYet')}</div>
          ) : (
            patients.map((p) => {
              const bg = p.profileColor || avatarColor(p.name);
              const workouts = Number(p.sessionsCount || 0);
              const todayCount = todayCountsByPatientId.get(p.id) || 0;
              const goalMet = todayCount >= Number(p.dailyGoal || 1);
              const dueNow = isReminderDueNow(p, todayCount);
              const isLast = lastProfileId === p.id;

              return (
                <button
                  key={p.id}
                  type="button"
                  className={`profile-card ${isLast ? 'last-used' : ''}`}
                  onClick={() => onSelectPatient(p)}
                  aria-label={`Select profile: ${p.name}`}
                >
                  <div className="profile-avatar" style={{ backgroundColor: bg }}>
                    {initials(p.name)}
                  </div>
                  <div className="profile-name">{p.name}</div>
                  <div className="profile-meta">{formatKneeLabel(p.affectedKnee, t)}</div>
                  <div
                    className={`profile-meta-pill ${
                      goalMet ? 'done-today' : dueNow ? 'due-today' : ''
                    }`}
                  >
                    {goalMet
                      ? t('doneToday')
                      : dueNow
                        ? `Due (${p.reminderTime})`
                        : workouts > 0
                          ? t(workouts === 1 ? 'workoutsCount' : 'workoutsCountPlural', { n: workouts })
                          : t('readyToStart')}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {patients.length > 3 && (
          <button
            type="button"
            className="carousel-arrow-btn"
            aria-label="Scroll profiles right"
            onClick={() => scrollBy(150)}
          >
            <ChevronRight size={20} />
          </button>
        )}
      </div>

      {/* Footer actions */}
      <div className="profile-footer">
        <button
          type="button"
          className="btn btn-success profile-action-btn"
          disabled={isBootstrapping}
          onClick={onAddProfile}
        >
          <PlusCircle size={17} aria-hidden="true" />
          {t('addProfile')}
        </button>
        <button
          type="button"
          className="btn btn-dark profile-action-btn"
          disabled={isBootstrapping}
          onClick={onClinicianAccess}
        >
          {hasPin ? <Lock size={15} aria-hidden="true" /> : <SlidersHorizontal size={15} aria-hidden="true" />}
          {t('physioSetup')}
        </button>
      </div>
    </div>
  );
}
