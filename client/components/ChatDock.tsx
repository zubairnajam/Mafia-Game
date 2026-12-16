'use client';
import { useEffect, useRef, useState } from 'react';
import { useGame } from '../store/gameStore';
import { audio } from '../lib/audio';
import { avatarColor, initials } from '../lib/roles';
import { isMafiaRole, NIGHT, type RoomView } from '../lib/types';
import { canRecord, stopVoice } from '../lib/voice';
import { Chat, Mark, Notebook } from './Icons';
import { MicIcon, SendIcon, VoiceNote, VoiceRecorder } from './Voice';

type Panel = 'town' | 'mafia' | 'notes';

interface Line {
  id: string;
  message: string;
  senderId?: string;
  senderName?: string;
  voice?: { id: string; duration: number };
  mine?: boolean;
  system?: boolean;
}

/** Height of the on-screen keyboard where the browser doesn't resize the page itself (iOS). */
function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); };
  }, []);
  return inset;
}

function Messages({ lines, empty }: { lines: Line[]; empty: string }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true); // follow new messages unless the reader scrolled up
  useEffect(() => {
    if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines.length]);

  return (
    <div
      className="cp-msgs" ref={box} role="log" aria-live="polite" tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
    >
      {lines.length === 0 && <p className="cp-empty">{empty}</p>}
      {lines.map((m, i) => {
        if (m.system) return <p key={m.id} className="cp-system">{m.message}</p>;
        const prev = lines[i - 1];
        const grouped = !!prev && !prev.system && prev.senderId === m.senderId;
        return (
          <div key={m.id} className={`cp-msg ${m.mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}`}>
            {!m.mine && (
              <span className="avatar" aria-hidden style={{ background: avatarColor(m.senderName ?? '') }}>{initials(m.senderName ?? '')}</span>
            )}
            <div>
              {!m.mine && !grouped && <b>{m.senderName}</b>}
              <span className="bubble">{m.voice ? <VoiceNote id={m.voice.id} duration={m.voice.duration} from={m.senderName ?? ''} /> : m.message}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Composer({ disabledReason, placeholder, onSend, voice = false }: {
  disabledReason: string | null; placeholder: string; onSend: (text: string) => Promise<{ error?: string }>; voice?: boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // On a computer you can type straight away; on touch that would pop the keyboard up unasked.
    if (window.matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, []);

  // If chat closes mid-recording, forget it so the mic doesn't start by itself in the morning.
  if (disabledReason && recording) setRecording(false);
  if (disabledReason) return <p className="cp-closed">{disabledReason}</p>;

  if (recording) return <VoiceRecorder onClose={() => setRecording(false)} />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const msg = text.trim();
    if (!msg) return;
    setText('');
    input.current?.focus();
    const res = await onSend(msg);
    if (res.error) setText((now) => now || msg); // don't lose what they typed
  };

  return (
    <form className="cp-form" onSubmit={submit}>
      <input
        ref={input} className="field" value={text} onChange={(e) => setText(e.target.value)}
        placeholder={placeholder} aria-label={placeholder} maxLength={200} enterKeyHint="send" autoComplete="off"
      />
      {voice && !text.trim() && canRecord() ? (
        <button key="mic" type="button" className="cp-send" aria-label="Record a voice message" onClick={() => setRecording(true)}><MicIcon /></button>
      ) : (
        <button key="send" className="cp-send" aria-label="Send" disabled={!text.trim()}><SendIcon /></button>
      )}
    </form>
  );
}

/**
 * Chat buttons in the thumb corner. Everyone has the town chat; the Mafia also get their own
 * separate window and the Detective gets notes. Closed by default so the cards stay the focus.
 */
export default function ChatDock({ view }: { view: RoomView }) {
  const town = useGame((s) => s.townChat);
  const townSeen = useGame((s) => s.townSeen);
  const markTownSeen = useGame((s) => s.markTownSeen);
  const sendTown = useGame((s) => s.sendTown);
  const sendMafia = useGame((s) => s.sendChat);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [mafiaSeen, setMafiaSeen] = useState(0);
  const keyboard = useKeyboardInset();

  const { me, status } = view;
  const inMatch = status !== 'LOBBY' && status !== 'END';
  const hasMafia = inMatch && isMafiaRole(me.role);
  const hasNotes = inMatch && me.role === 'DETECTIVE';
  const open = (panel === 'mafia' && !hasMafia) || (panel === 'notes' && !hasNotes) ? null : panel;

  const townUnread = open === 'town' ? 0 : town.filter((m) => m.kind === 'message' && m.senderId !== me.id && m.timestamp > townSeen).length;
  const mafiaUnread = open === 'mafia' ? 0 : view.mafiaChat.filter((m) => m.senderId !== me.id && m.timestamp > mafiaSeen).length;

  // Whatever was on screen counts as read when you switch or close.
  const go = (next: Panel | null) => {
    audio.sfx('click');
    if (open === 'town' || next === 'town') markTownSeen();
    if (open === 'mafia' || next === 'mafia') setMafiaSeen(view.mafiaChat.at(-1)?.timestamp ?? 0);
    setPanel(next);
  };

  // Soft ping for messages from other people.
  const incoming = town.filter((m) => m.kind === 'message' && m.senderId !== me.id).at(-1)?.id
    + '|' + view.mafiaChat.filter((m) => m.senderId !== me.id).at(-1)?.id;
  const lastIncoming = useRef(incoming);
  useEffect(() => {
    if (incoming !== lastIncoming.current) audio.sfx('chat');
    lastIncoming.current = incoming;
  }, [incoming]);

  useEffect(() => stopVoice, []); // leaving the room stops playback

  // On wide screens the board makes room for the panel instead of being covered by it.
  const isOpen = open !== null;
  useEffect(() => {
    document.documentElement.classList.toggle('chat-open', isOpen);
    return () => document.documentElement.classList.remove('chat-open');
  }, [isOpen]);

  const townClosed = view.canTownChat ? null
    : !me.isAlive && !NIGHT.has(status) ? 'You’re out of the game. You can read, but not write.'
      : 'Chat is closed at night. It opens again in the morning.';
  const mafiaClosed = !me.isAlive ? 'You’re out of the game. You can read, but not write.'
    : NIGHT.has(status) ? null : 'Mafia chat is only open at night.';

  const badge = (n: number) => n > 0 && <span className="dock-badge">{n > 9 ? '9+' : n}</span>;
  const invite = status === 'DAY' && me.isAlive && !open;

  return (
    <>
      <nav className="dock" aria-label="Chat">
        {hasNotes && (
          <button className="dock-btn notes" aria-label="Case notes" aria-expanded={open === 'notes'} onClick={() => go(open === 'notes' ? null : 'notes')}><Notebook /></button>
        )}
        {hasMafia && (
          <button className="dock-btn mafia" aria-label={`Mafia chat${mafiaUnread ? `, ${mafiaUnread} unread` : ''}`} aria-expanded={open === 'mafia'} onClick={() => go(open === 'mafia' ? null : 'mafia')}>
            <Mark width={28} height={28} />{badge(mafiaUnread)}
          </button>
        )}
        <button className={`dock-btn town ${invite ? 'invite' : ''}`} aria-label={`Town chat${townUnread ? `, ${townUnread} unread` : ''}`} aria-expanded={open === 'town'} onClick={() => go(open === 'town' ? null : 'town')}>
          <Chat width={24} height={24} />{invite && <span>Discuss</span>}{badge(townUnread)}
        </button>
      </nav>

      {open && (
        <>
          <div className="cp-backdrop" onClick={() => go(null)} />
          <section
            className={`cp ${open}`} aria-label={open === 'town' ? 'Town chat' : open === 'mafia' ? 'Mafia chat' : 'Case notes'}
            style={{ '--kb': `${keyboard}px` } as React.CSSProperties}
            onKeyDown={(e) => { if (e.key === 'Escape') go(null); }}
          >
            <header className="cp-head">
              <span className="cp-icon" aria-hidden>{open === 'town' ? <Chat /> : open === 'mafia' ? <Mark width={24} height={24} /> : <Notebook />}</span>
              <div>
                <strong>{open === 'town' ? 'Town chat' : open === 'mafia' ? 'Mafia chat' : 'Case notes'}</strong>
                <small>{open === 'town' ? 'Everyone can see this' : open === 'mafia' ? 'Only the Mafia can see this' : 'Only you can see this'}</small>
              </div>
              <button className="cp-close" aria-label="Close" onClick={() => go(null)}>✕</button>
            </header>

            {open === 'town' && (
              <>
                <Messages
                  key="town" empty="No messages yet. Who do you suspect?"
                  lines={town.map((m) => ({ id: m.id, message: m.message, senderId: m.senderId, senderName: m.senderName, voice: m.voice, mine: m.senderId === me.id, system: m.kind === 'system' }))}
                />
                <Composer key="town-form" disabledReason={townClosed} placeholder="Message everyone" onSend={sendTown} voice />
              </>
            )}
            {open === 'mafia' && (
              <>
                <Messages
                  key="mafia" empty="No messages yet. Agree on a target here."
                  lines={view.mafiaChat.map((m) => ({ id: m.id, message: m.message, senderId: m.senderId, senderName: m.senderName, mine: m.senderId === me.id }))}
                />
                <Composer key="mafia-form" disabledReason={mafiaClosed} placeholder="Message the Mafia" onSend={sendMafia} />
              </>
            )}
            {open === 'notes' && (
              <div className="cp-msgs">
                {view.investigations.length === 0 && <p className="cp-empty">Players you investigate will be listed here.</p>}
                {view.investigations.map((r) => (
                  <div key={r.round} className="cp-note">
                    <span>Night {r.round}</span><strong>{r.targetName}</strong>
                    <em className={r.isMafia ? 'bad' : 'good'}>{r.isMafia ? 'Mafia' : 'Not Mafia'}</em>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
