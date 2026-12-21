'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2, Loader2, Send, Volume2 } from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { sendExpoPushDetailed } from '@/services/pushService';

interface NotificationLog {
  id: string;
  title: string;
  body: string;
  target: string;
  priority: 'LOUD_ALARM' | 'NORMAL';
  sentCount: number;
  sentBy: string;
  createdAt: string;
}

export const NotificationsModule: React.FC = () => {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [target, setTarget] = useState<'CUSTOMERS' | 'RIDERS' | 'SHOPS' | 'ALL'>('CUSTOMERS');
  const [priority, setPriority] = useState<'LOUD_ALARM' | 'NORMAL'>('LOUD_ALARM');
  const [sending, setSending] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [logs, setLogs] = useState<NotificationLog[]>([]);

  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(20)),
      (snap) => setLogs(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotificationLog, 'id'>) }))),
      (err) => {
        console.warn('notifications listener error:', err);
        setErrorMsg('Unable to load broadcast history (publish updated firestore.rules in Firebase Console).');
      }
    );
    return () => unsub();
  }, []);

  const handleSendPush = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    setSending(true);
    setStatusMsg('');
    setErrorMsg('');

    try {
      const collectTokens = (docs: any[]) => {
        const out: string[] = [];
        for (const d of docs) {
          const data = d.data() as any;
          const tok = data.expoPushToken || data.fcmToken;
          if (
            typeof tok === 'string' &&
            (tok.startsWith('ExponentPushToken[') || tok.startsWith('ExpoPushToken['))
          ) {
            out.push(tok);
          }
        }
        return Array.from(new Set(out));
      };

      const wantCustomers = target === 'CUSTOMERS' || target === 'ALL';
      const wantRiders = target === 'RIDERS' || target === 'ALL';
      const wantShops = target === 'SHOPS' || target === 'ALL';

      const [uSnap, rSnap, sSnap] = await Promise.all([
        wantCustomers ? getDocs(collection(db, 'users')) : Promise.resolve(null),
        wantRiders ? getDocs(collection(db, 'riders')) : Promise.resolve(null),
        wantShops ? getDocs(collection(db, 'shops')) : Promise.resolve(null),
      ]);

      const audiences: Array<{ label: string; tokens: string[]; channelId: string; sound?: string }> = [];
      if (uSnap) {
        audiences.push({
          label: 'Customers',
          tokens: collectTokens(uSnap.docs),
          channelId: 'gozi_customer_orders_v3',
          sound: 'default',
        });
      }
      if (rSnap) {
        audiences.push({
          label: 'Riders',
          tokens: collectTokens(rSnap.docs),
          channelId: 'gozi_rider_orders_alarm_v3',
          sound: priority === 'LOUD_ALARM' ? 'order_alarm.wav' : 'default',
        });
      }
      if (sSnap) {
        audiences.push({
          label: 'Shops',
          tokens: collectTokens(sSnap.docs),
          channelId: 'gozi_shop_orders_alarm_v3',
          sound: priority === 'LOUD_ALARM' ? 'order_alarm.wav' : 'default',
        });
      }

      // Send each audience separately so each app receives its exact Android notification channel & experience batch
      const results = await Promise.all(
        audiences.map(async (aud) => {
          if (aud.tokens.length === 0) return { label: aud.label, total: 0, sent: 0, errors: [] as string[] };
          const res = await sendExpoPushDetailed({
            tokens: aud.tokens,
            title: title.trim(),
            body: body.trim(),
            priority: priority === 'LOUD_ALARM' ? 'high' : 'normal',
            channelId: aud.channelId,
            sound: aud.sound,
            data: { type: 'ADMIN_BROADCAST', target: aud.label.toUpperCase() },
          });
          return { label: aud.label, total: aud.tokens.length, sent: res.sent, errors: res.errors };
        })
      );

      const totalTokens = results.reduce((sum, r) => sum + r.total, 0);
      const sent = results.reduce((sum, r) => sum + r.sent, 0);
      const allErrors = results.flatMap((r) => r.errors.map((err) => `${r.label}: ${err}`));
      const breakdown = results.map((r) => `${r.label} ${r.sent}/${r.total}`).join(' • ');

      const nowIso = new Date().toISOString();
      const ref = doc(collection(db, 'notifications'));
      await setDoc(ref, {
        id: ref.id,
        title: title.trim(),
        body: body.trim(),
        target,
        priority,
        sentCount: sent,
        sentBy: auth.currentUser?.email || 'admin@gozi.app',
        createdAt: nowIso,
      });

      if (totalTokens === 0) {
        setStatusMsg(`Announcement saved. 0 devices have registered push tokens for ${target} yet (open the mobile app & allow notifications first).`);
      } else if (allErrors.length > 0 && sent === 0) {
        setErrorMsg(`Saved in-app, but Expo Push failed (${allErrors.slice(0, 2).join(' | ')}). Ensure Firebase FCM V1 key is uploaded in EAS Credentials.`);
      } else if (allErrors.length > 0) {
        setStatusMsg(`Dispatched ${sent}/${totalTokens} (${breakdown}). Some tickets failed: ${allErrors[0]}`);
      } else {
        setStatusMsg(`Push notification dispatched to ${sent}/${totalTokens} device(s) (${breakdown}).`);
      }
      setTitle('');
      setBody('');
    } catch (err: any) {
      console.error('Failed to send push notification:', err);
      setErrorMsg(err?.message || 'Failed to send push notification.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <form onSubmit={handleSendPush} className="bg-white rounded-2xl border border-gray-200 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <Bell size={20} />
          </div>
          <div>
            <h3 className="text-sm font-black text-gray-900">Send Push Notification</h3>
            <p className="text-xs text-gray-500">Broadcast instant push alerts to Customers, Riders &amp; Partner Shops.</p>
          </div>
        </div>

        {statusMsg && (
          <div className="flex items-center gap-2 bg-emerald-50 text-emerald-800 px-3 py-2 rounded-xl text-xs font-bold">
            <CheckCircle2 size={15} className="shrink-0" /> <span>{statusMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div className="flex items-center gap-2 bg-red-50 text-red-700 border border-red-200 px-3 py-2 rounded-xl text-xs font-bold">
            <AlertTriangle size={15} className="shrink-0" /> <span>{errorMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-bold text-gray-600">Target Audience</label>
            <select
              value={target}
              onChange={(e) => setTarget(e.target.value as any)}
              className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            >
              <option value="CUSTOMERS">All Customers (Consumer App)</option>
              <option value="RIDERS">All Riders (Rider App)</option>
              <option value="SHOPS">All Partner Shops</option>
              <option value="ALL">Everyone (Customers + Riders + Shops)</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] font-bold text-gray-600">Sound & Priority</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as any)}
              className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            >
              <option value="LOUD_ALARM">Loud Alarm & Vibration</option>
              <option value="NORMAL">Standard Alert</option>
            </select>
          </div>
        </div>

        <div>
          <label className="text-[11px] font-bold text-gray-600">Notification Title</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Peak Hour Bonus Active in Hetauda Central!"
            className="w-full mt-1 px-3 py-2.5 text-xs font-bold border rounded-xl bg-gray-50"
            required
          />
        </div>

        <div>
          <label className="text-[11px] font-bold text-gray-600">Message</label>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            placeholder="Write a clear message for riders or partner shops..."
            className="w-full mt-1 px-3 py-2 text-xs font-bold border rounded-xl bg-gray-50"
            required
          />
        </div>

        <button
          type="submit"
          disabled={sending}
          className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 rounded-xl text-xs font-black"
        >
          {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          <span>{sending ? 'Sending...' : 'Send Push Notification'}</span>
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-3">
        <div className="flex items-center gap-2">
          <Volume2 size={18} className="text-orange-600" />
          <h3 className="text-sm font-black text-gray-900">Recent Broadcasts</h3>
        </div>
        <div className="space-y-2.5 max-h-96 overflow-y-auto">
          {logs.length === 0 && <p className="text-xs text-gray-500">No broadcasts sent yet.</p>}
          {logs.map((l) => (
            <div key={l.id} className="p-3 rounded-xl border border-gray-100 bg-gray-50 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-gray-900">{l.title}</span>
                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                  {l.target} • {l.sentCount} devices
                </span>
              </div>
              <p className="text-xs text-gray-600">{l.body}</p>
              <p className="text-[10px] text-gray-400">{new Date(l.createdAt).toLocaleString()}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
