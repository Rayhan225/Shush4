import { useEffect, useState } from 'react';
import type { AutoSaverMode } from '../types/shush';

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  level: number;
}

interface NetworkInfoLike extends EventTarget {
  saveData?: boolean;
  effectiveType?: string;
}

export interface DevicePowerNetworkState {
  effectiveBatterySaver: boolean;
  effectiveBandwidthSaver: boolean;
  isBackgrounded: boolean;
  batteryLevel: number | null;
  batteryCharging: boolean | null;
  networkEffectiveType: string | null;
}

export function useDevicePowerNetwork(
  batteryPref: AutoSaverMode,
  bandwidthPref: AutoSaverMode
): DevicePowerNetworkState {
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [batteryCharging, setBatteryCharging] = useState<boolean | null>(null);
  const [osSaveData, setOsSaveData] = useState<boolean>(false);
  const [networkEffectiveType, setNetworkEffectiveType] = useState<string | null>(null);
  const [isBackgrounded, setIsBackgrounded] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );

  useEffect(() => {
    const onVis = () => setIsBackgrounded(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Real Battery Status API (supported on Android Chrome)
  useEffect(() => {
    let batteryObj: BatteryManagerLike | null = null;
    const syncBattery = () => {
      if (!batteryObj) return;
      setBatteryLevel(Math.round(batteryObj.level * 100));
      setBatteryCharging(batteryObj.charging);
    };

    const nav = navigator as unknown as { getBattery?: () => Promise<BatteryManagerLike> };
    if (nav.getBattery) {
      nav
        .getBattery()
        .then((b) => {
          batteryObj = b;
          syncBattery();
          b.addEventListener('levelchange', syncBattery);
          b.addEventListener('chargingchange', syncBattery);
        })
        .catch(() => undefined);
    }

    return () => {
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', syncBattery);
        batteryObj.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, []);

  // Real Network Information API (supported on Android Chrome)
  useEffect(() => {
    const nav = navigator as unknown as { connection?: NetworkInfoLike };
    const conn = nav.connection;
    if (!conn) return;

    const syncConn = () => {
      setOsSaveData(Boolean(conn.saveData));
      setNetworkEffectiveType(conn.effectiveType || null);
    };
    syncConn();
    conn.addEventListener?.('change', syncConn);
    return () => conn.removeEventListener?.('change', syncConn);
  }, []);

  const lowBattery = batteryLevel !== null && batteryLevel <= 20 && batteryCharging === false;
  const weakNetwork =
    osSaveData ||
    networkEffectiveType === 'slow-2g' ||
    networkEffectiveType === '2g' ||
    networkEffectiveType === '3g';

  const effectiveBatterySaver =
    batteryPref === 'on' ? true : batteryPref === 'off' ? false : lowBattery || osSaveData;

  const effectiveBandwidthSaver =
    bandwidthPref === 'on' ? true : bandwidthPref === 'off' ? false : weakNetwork;

  return {
    effectiveBatterySaver,
    effectiveBandwidthSaver,
    isBackgrounded,
    batteryLevel,
    batteryCharging,
    networkEffectiveType,
  };
}
