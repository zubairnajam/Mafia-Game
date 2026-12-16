'use client';
import { useEffect, useRef, useState } from 'react';
import { useGame } from '../store/gameStore';
import { roleMeta } from '../lib/roles';
import PlayingCard from './PlayingCard';
import { audio } from '../lib/audio';
import { isMafiaRole, NIGHT, type PlayerView, type RoomView } from '../lib/types';
import { Chat, Notebook } from './Icons';

/* ── countdown ─────────────────────────────────────────────────────────── */
function useCountdown(endsAt: number | null, skew: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!endsAt) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [endsAt]);
  if (!endsAt) return null;
  return Math.max(0, endsAt - (now + skew));
}

function Timer({ view }: { view: RoomView }) {
  const skew = useGame((s) => s.clockSkew);
  const left = useCountdown(view.phaseEndsAt, skew);
  if (left == null) return null;
  const frac = Math.min(1, left / Math.max(1, view.phaseDurationMs ?? left));
  const secs = Math.ceil(left / 1000);
  return (
    <div className={`timer ${secs <= 10 ? 'urgent' : ''}`} aria-label={`${secs} seconds left`}>
      <div className="timer-bar"><i style={{ transform: `scaleX(${frac})` }} /></div>
      <span>{secs}s</span>
    </div>
  );
}

/* ── copy ──────────────────────────────────────────────────────────────── */
function phaseText(view: RoomView): { title: string; sub: string } {
  const { status, me, isActing, round } = view;
  const mafia = isMafiaRole(me.role);
  if (!me.isAlive) return { title: NIGHT.has(status) ? `Night ${round}` : 'Day', sub: 'You’ve been eliminated. You can keep watching.' };
  switch (status) {
    case 'MAFIA_TURN':
      return { title: `Night ${round}`, sub: mafia ? (view.myNightTarget ? 'Vote locked in. Waiting for your partners — you can still switch.' : 'Pick a target with your team.') : 'The Mafia is choosing a target…' };
    case 'DETECTIVE_TURN':
      return { title: `Night ${round}`, sub: isActing ? (view.myNightTarget ? 'Investigation done. Check your notes.' : 'Choose someone to investigate.') : 'The Detective is investigating…' };
    case 'DOCTOR_TURN':
      return { title: `Night ${round}`, sub: isActing ? (view.myNightTarget ? 'You’re protecting them tonight.' : 'Choose someone to protect.') : 'The Doctor is choosing someone to save…' };
    case 'DAY':
      return { title: `Day ${round}`, sub: view.votes[me.id] ? 'Vote locked in. Waiting for the others…' : 'Talk it over and vote out a suspect.' };
    default:
      return { title: 'Results', sub: 'Counting up what happened…' };
  }
}

/* ── fit cards to the play area ───────────────────────────────────────── */
const CARD_RATIO = 0.7; // width / height, like a playing card
const GAP = 12;
const MIN_W = 104;
const MAX_W = 230;

/** Picks the column count that makes the cards as large as possible while all fit on screen. */
function useFitGrid(ref: React.RefObject<HTMLDivElement | null>, count: number) {
  const [size, setSize] = useState({ cols: 3, w: 140 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const W = el.clientWidth;
      const H = Math.max(el.clientHeight, 260);
      let best = { cols: 1, w: 0 };
      for (let cols = 1; cols <= count; cols++) {
        const rows = Math.ceil(count / cols);
        const byW = (W - GAP * (cols - 1)) / cols;
        const byH = ((H - GAP * (rows - 1)) / rows) * CARD_RATIO;
        const w = Math.min(byW, byH, MAX_W);
        if (w > best.w) best = { cols, w };
      }
      if (best.w < MIN_W) {
        // Too many players to fit without scrolling: keep cards readable and scroll instead.
        const cols = Math.max(1, Math.floor((W + GAP) / (MIN_W + GAP)));
        best = { cols, w: Math.min(MAX_W, (W - GAP * (cols - 1)) / cols) };
      }
      setSize({ cols: best.cols, w: Math.floor(best.w) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, count]);
  return size;
}

/* ── side panels ───────────────────────────────────────────────────────── */
function MafiaChat({ view }: { view: RoomView }) {
  const sendChat = useGame((s) => s.sendChat);
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [view.mafiaChat.length]);

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    const msg = text.trim();
    if (!msg) return;
    setText('');
    sendChat(msg);
  };
  const open = NIGHT.has(view.status) && view.me.isAlive;

  return (
    <div className="panel chat">
      <div className="chat-head">
        <span style={{ color: 'var(--red)' }}>✦</span>
        <strong>Family Channel</strong>
        <span className="eyebrow" style={{ marginLeft: 'auto' }}>Mafia only</span>
      </div>
      <div className="chat-msgs">
        {view.mafiaChat.length === 0 && <p style={{ color: 'var(--muted)', fontStyle: 'italic', margin: 'auto', textAlign: 'center' }}>Speak freely. Only the family can hear.</p>}
        {view.mafiaChat.map((m) => (
          <div key={m.id} className="chat-msg"><b>{m.senderName}</b><span>{m.message}</span></div>
        ))}
        <div ref={endRef} />
      </div>
      <form className="chat-form" onSubmit={send}>
        <input
          className="field" placeholder={open ? 'Whisper to the family…' : 'Channel opens at night'}
          value={text} onChange={(e) => setText(e.target.value)} maxLength={200} disabled={!open} enterKeyHint="send"
        />
        <button className="btn btn-danger" disabled={!open || !text.trim()}>Send</button>
      </form>
    </div>
  );
}

function DetectiveNotes({ view }: { view: RoomView }) {
  return (
    <div className="panel">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ color: 'var(--blue)' }}>◎</span>
        <strong className="title-serif">Case Notes</strong>
      </div>
      {view.investigations.length === 0 ? (
        <p style={{ color: 'var(--muted)', fontStyle: 'italic', margin: '10px 0 0', fontSize: 14 }}>No investigations yet.</p>
      ) : (
        <ul className="notes">
          {view.investigations.map((r) => (
            <li key={r.round}>
              <span>Night {r.round}: <strong>{r.targetName}</strong></span>
              <span style={{ color: r.isMafia ? 'var(--red)' : 'var(--green)', fontWeight: 700 }}>{r.isMafia ? 'MAFIA' : 'Innocent'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ── screen ────────────────────────────────────────────────────────────── */
export default function Game({ view }: { view: RoomView }) {
  const nightAction = useGame((s) => s.nightAction);
  const vote = useGame((s) => s.vote);
  // A pending pick belongs to one phase; it is ignored automatically once the phase changes.
  const phaseKey = `${view.status}:${view.round}`;
  const [pendingPick, setPendingPick] = useState<{ id: string; phase: string } | null>(null);
  const pending = pendingPick?.phase === phaseKey ? pendingPick.id : null;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [seenChat, setSeenChat] = useState(0);

  const { me, status } = view;
  const mafia = isMafiaRole(me.role);
  const meta = roleMeta(me.role);
  const { title, sub } = phaseText(view);
  const isNight = NIGHT.has(status);

  const myChoice = status === 'DAY' ? view.votes[me.id] ?? null : view.myNightTarget;

  const canPick = (p: PlayerView) => {
    if (!me.isAlive || !p.isAlive || pending) return false;
    // Mafia may change their team vote until everyone has voted; others lock in.
    if (status === 'MAFIA_TURN' && view.isActing && mafia) return !isMafiaRole(p.role) && myChoice !== p.id;
    if (myChoice) return false;
    if (status === 'DAY') return p.id !== me.id;
    if (!view.isActing) return false;
    if (status === 'MAFIA_TURN') return mafia && !isMafiaRole(p.role);
    if (status === 'DETECTIVE_TURN') return p.id !== me.id;
    if (status === 'DOCTOR_TURN') return true;
    return false;
  };

  // Detective: play a short investigation animation on the chosen card before showing the result.
  const [scanId, setScanId] = useState<string | null>(null);
  useEffect(() => {
    if (!scanId) return;
    const t = setTimeout(() => setScanId(null), 2200);
    return () => clearTimeout(t);
  }, [scanId]);

  const effectFor = (p: PlayerView): 'aim' | 'scan' | 'guard' | null => {
    if (p.id === scanId) return 'scan';
    if (status === 'MAFIA_TURN' && mafia && Object.values(view.votes).includes(p.id)) return 'aim';
    if (status === 'DOCTOR_TURN' && view.isActing && (myChoice === p.id || pending === p.id)) return 'guard';
    return null;
  };
  const verdictFor = (p: PlayerView): 'mafia' | 'clear' | null => {
    const r = [...view.investigations].reverse().find((x) => x.targetId === p.id);
    return r ? (r.isMafia ? 'mafia' : 'clear') : null;
  };

  const pick = async (p: PlayerView) => {
    if (status === 'DETECTIVE_TURN') { setScanId(p.id); audio.sfx('scan'); }
    else if (status === 'DOCTOR_TURN') audio.sfx('shield');
    audio.sfx(status === 'DAY' ? 'vote' : 'click');
    if (navigator.vibrate) navigator.vibrate(20);
    setPendingPick({ id: p.id, phase: phaseKey });
    const res = status === 'DAY' ? await vote(p.id) : await nightAction(p.id);
    // Mafia can re-vote, so their pick is driven by the server state rather than held locally.
    if (res.error || status === 'MAFIA_TURN') setPendingPick(null);
  };

  const gridRef = useRef<HTMLDivElement>(null);
  const grid = useFitGrid(gridRef, view.players.length);
  const voteCounts: Record<string, number> = {};
  for (const t of Object.values(view.votes)) voteCounts[t] = (voteCounts[t] || 0) + 1;

  const showChat = mafia;
  const showNotes = me.role === 'DETECTIVE';
  const hasSide = showChat || showNotes;
  const unread = view.mafiaChat.length > seenChat && !sheetOpen;

  const lastChat = useRef(view.mafiaChat.length);
  useEffect(() => {
    if (view.mafiaChat.length > lastChat.current) audio.sfx('chat');
    lastChat.current = view.mafiaChat.length;
  }, [view.mafiaChat.length]);

  const side = (
    <>
      {showChat && <MafiaChat view={view} />}
      {showNotes && <DetectiveNotes view={view} />}
    </>
  );

  return (
    <main style={{ display: 'flex', flexDirection: 'column', flex: 1, width: '100%', maxWidth: 1200, margin: '0 auto' }}>
      <header className="panel hud">
        <div style={{ minWidth: 0 }}>
          <p className="eyebrow" style={{ margin: 0, color: isNight ? '#9fb0e8' : 'var(--gold)' }}>
            {isNight ? '☾ Night phase' : status === 'DAY' ? '☀ Day phase' : '…'}
          </p>
          <h1 className="phase-title">{title}</h1>
          <p className="phase-sub">{sub}</p>
        </div>
        <div className="role-chip" style={{ borderColor: meta.color + '66' }}>
          <span className="eyebrow">Your role</span>
          <strong style={{ color: meta.color }}>{meta.glyph} {meta.label}</strong>
        </div>
        <div style={{ gridColumn: '1 / -1' }}><Timer view={view} /></div>
      </header>

      <div className={`game-body ${hasSide ? 'with-chat' : ''}`}>
        <div className="play-area" ref={gridRef}>
          <div className="grid" style={{ gridTemplateColumns: `repeat(${grid.cols}, ${grid.w}px)`, '--cw': `${grid.w}px` } as React.CSSProperties}>
            {view.players.map((p, i) => (
              <PlayingCard
                key={p.id} index={i} name={p.name} role={p.role} isMe={p.id === me.id}
                dead={!p.isAlive} away={!p.connected}
                selectable={canPick(p)}
                selected={myChoice === p.id || pending === p.id}
                votes={voteCounts[p.id] || 0}
                effect={effectFor(p)}
                verdict={verdictFor(p)}
                onClick={() => pick(p)}
              />
            ))}
          </div>
        </div>
        {hasSide && <aside className="side side-desktop">{side}</aside>}
      </div>

      {hasSide && (
        <>
          <div className="fab">
            <button className={`btn ${showChat ? 'btn-danger' : ''}`} onClick={() => { audio.sfx('click'); setSheetOpen(true); setSeenChat(view.mafiaChat.length); }}>
              {showChat ? <><Chat width={18} /> Family</> : <><Notebook width={18} /> Notes</>}
            </button>
            {showChat && unread && <span className="unread" />}
          </div>
          {sheetOpen && (
            <>
              <div className="sheet-backdrop" onClick={() => { setSheetOpen(false); setSeenChat(view.mafiaChat.length); }} />
              <div className="sheet" role="dialog" aria-label={showChat ? 'Mafia chat' : 'Case notes'}>
                <div className="sheet-grip" />
                <div className="side">{side}</div>
              </div>
            </>
          )}
        </>
      )}
    </main>
  );
}
