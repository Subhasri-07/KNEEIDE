import React from 'react';
import { Activity, AlertOctagon, Plug, SlidersHorizontal, Unplug } from 'lucide-react';
import { HARDWARE_SENSOR_LIMITS } from '../../core/config/presets.js';
import { SIMULATION_MODES } from '../../core/sensor/simulatedSensorService.js';

export default function SimulatorControls({
  simStatus,
  currentPressureKpa = null,
  minPressure,
  maxPressure,
  onSetPressure,
  onSetMode,
  onSetConnected,
  onSetForceInvalid,
  onSetInstantResponse,
}) {
  const belowTarget = minPressure <= 2 ? 0 : Math.max(1, Math.round(minPressure * 0.55));
  const midTarget = Math.round((minPressure + maxPressure) / 2);
  const aboveTarget = Math.min(
    HARDWARE_SENSOR_LIMITS.SIM_OVERPRESSURE_MAX_KPA,
    Math.round(maxPressure + 8)
  );
  const isAuto = simStatus.mode === SIMULATION_MODES.AUTO_CYCLE;

  const displayedKpa =
    isAuto && typeof currentPressureKpa === 'number'
      ? currentPressureKpa.toFixed(1)
      : simStatus.targetPressureKpa;

  return (
    <section className="card simulator-panel" aria-labelledby="sim-controls-heading">
      <div className="card-header">
        <h2 id="sim-controls-heading" className="card-title" style={{ color: '#78350f' }}>
          <SlidersHorizontal size={15} aria-hidden="true" />
          Simulated Sensor Controls (0–40 kPa Pad)
        </h2>
        <span className="badge badge-sim">Source: simulated</span>
      </div>

      <div className="btn-row">
        <button
          type="button"
          className={`btn btn-sm ${!isAuto ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => onSetMode(SIMULATION_MODES.MANUAL)}
        >
          Manual Slider
        </button>
        <button
          type="button"
          className={`btn btn-sm ${isAuto ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => onSetMode(SIMULATION_MODES.AUTO_CYCLE)}
        >
          <Activity size={13} aria-hidden="true" />
          Auto Waveform
        </button>
        <button
          type="button"
          className={`btn btn-sm ${simStatus.connected ? 'btn-danger' : 'btn-success'}`}
          onClick={() => onSetConnected(!simStatus.connected)}
        >
          {simStatus.connected ? (
            <>
              <Unplug size={13} aria-hidden="true" />
              Disconnect
            </>
          ) : (
            <>
              <Plug size={13} aria-hidden="true" />
              Reconnect
            </>
          )}
        </button>
        <button
          type="button"
          className={`btn btn-sm ${simStatus.forceInvalid ? 'btn-warning' : 'btn-secondary'}`}
          onClick={() => onSetForceInvalid(!simStatus.forceInvalid)}
          disabled={!simStatus.connected}
        >
          <AlertOctagon size={13} aria-hidden="true" />
          {simStatus.forceInvalid ? 'Clear Corrupt' : 'Corrupt Frame'}
        </button>
      </div>

      <div className="field">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <label htmlFor="sim-pressure-slider">
            {isAuto ? 'Auto Waveform' : 'Manual Target'}: <strong>{displayedKpa} kPa</strong>
          </label>
          <label className="check-row" style={{ fontSize: 'var(--font-xs)' }}>
            <input
              type="checkbox"
              checked={simStatus.instantResponse}
              disabled={!simStatus.connected || isAuto}
              onChange={(e) => onSetInstantResponse(e.target.checked)}
            />
            Instant step response
          </label>
        </div>

        <input
          id="sim-pressure-slider"
          type="range"
          min={0}
          max={HARDWARE_SENSOR_LIMITS.SIM_OVERPRESSURE_MAX_KPA}
          step={0.5}
          className="sim-slider"
          disabled={!simStatus.connected || isAuto}
          value={simStatus.targetPressureKpa}
          onChange={(e) => onSetPressure(Number(e.target.value))}
        />
      </div>

      <div className="btn-row">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!simStatus.connected}
          onClick={() => {
            onSetMode(SIMULATION_MODES.MANUAL);
            onSetPressure(0);
          }}
        >
          0 kPa
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          style={{ borderColor: '#b91c1c', color: '#991b1b' }}
          disabled={!simStatus.connected}
          onClick={() => {
            onSetMode(SIMULATION_MODES.MANUAL);
            onSetPressure(belowTarget);
          }}
        >
          Below ({belowTarget})
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          style={{ borderColor: '#15803d', color: '#14532d' }}
          disabled={!simStatus.connected}
          onClick={() => {
            onSetMode(SIMULATION_MODES.MANUAL);
            onSetPressure(midTarget);
          }}
        >
          Inside ({midTarget})
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          style={{ borderColor: '#b45309', color: '#78350f' }}
          disabled={!simStatus.connected}
          onClick={() => {
            onSetMode(SIMULATION_MODES.MANUAL);
            onSetPressure(aboveTarget);
          }}
        >
          Above ({aboveTarget})
        </button>
      </div>
    </section>
  );
}
