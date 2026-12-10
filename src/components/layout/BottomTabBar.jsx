import React from 'react';
import { Activity, History, LayoutDashboard, Settings, Sliders, Users } from 'lucide-react';

const CLINICIAN_TABS = [
  { id: 'dashboard',  label: 'Home',     icon: LayoutDashboard },
  { id: 'patients',   label: 'Profiles', icon: Users },
  { id: 'config',     label: 'Config',   icon: Sliders },
  { id: 'monitoring', label: 'Monitor',  icon: Activity },
  { id: 'history',    label: 'History',  icon: History },
  { id: 'settings',   label: 'Setup',    icon: Settings },
];

export default function BottomTabBar({ activeSection, onNavigate }) {
  return (
    <nav className="bottom-tab-bar" aria-label="Physio setup navigation">
      {CLINICIAN_TABS.map(({ id, label, icon: Icon }) => {
        const isActive = activeSection === id;
        return (
          <button
            key={id}
            type="button"
            className={`tab-btn ${isActive ? 'active' : ''}`}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onNavigate(id)}
          >
            <Icon size={17} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
