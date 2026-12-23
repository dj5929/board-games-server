import type { ReactNode } from 'react';
import { RoomChat, type ChatMessage } from './RoomChat';
import type { Toast } from '../hooks/useToasts';

export interface RoomEventLogEntry {
  id: string;
  time: string;
  msg: string;
}

interface Props {
  reconnecting?: boolean;
  children: ReactNode;
  toasts: Toast[];
  eventLog: RoomEventLogEntry[];
  showEventLog: boolean;
  onCloseEventLog: () => void;
  /** Preserve game-specific headings (e.g. Cluedo's "Investigation Log"). */
  eventLogTitle?: string;
  /** Overlay drawer (default) or inline card (Ticket to Ride / Splendor / Cluedo). */
  eventLogVariant?: 'overlay' | 'inline';
  /** Keep Night of the Ninja's left-anchored overlay placement. */
  eventLogPosition?: 'right' | 'left';
  /** Show an explicit × close button in inline mode (Cluedo). */
  showInlineEventLogClose?: boolean;
  showChat: boolean;
  chatMessages: ChatMessage[];
  onSendChat: (text: string) => void;
  onCloseChat: () => void;
  localSenderId?: string | undefined;
  localSenderRole?: 'player' | 'spectator' | undefined;
  toastTone?: 'default' | 'amber' | 'emerald' | 'indigo' | 'orange';
  toastPosition?: 'bottom' | 'top';
}

const TOAST_TONE_CLASSES: Record<NonNullable<Props['toastTone']>, string> = {
  default: 'bg-gray-800 text-white border-gray-600',
  amber: 'bg-gray-900/95 border-amber-700/60 text-amber-100',
  emerald: 'bg-gray-900/95 border-emerald-500/60 text-emerald-100',
  indigo: 'bg-gray-900/95 border-indigo-500/60 text-white',
  orange: 'bg-gray-800 text-white border-orange-500/50',
};

const TOAST_POSITION_CLASSES: Record<NonNullable<Props['toastPosition']>, string> = {
  bottom: 'fixed bottom-4 left-4 right-4 sm:left-auto sm:bottom-6 sm:right-6 max-w-sm flex flex-col gap-2 z-50 pointer-events-none',
  top: 'fixed top-4 left-4 right-4 sm:left-auto sm:right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none',
};

const OVERLAY_POSITION_CLASSES: Record<NonNullable<Props['eventLogPosition']>, string> = {
  right: 'absolute top-24 right-4 md:right-8 w-[calc(100vw-2rem)] sm:w-80 md:w-96 max-h-96',
  left: 'fixed top-20 left-4 md:left-8 w-[calc(100vw-2rem)] sm:w-80 max-h-96',
};

/**
 * Shared Room Shell presentational chrome (Rule 13): reconnect banner, toast
 * overlay, event log drawer and RoomChat. Per-game headers and layouts remain
 * owned by each `*Room.tsx` and are rendered through `children`.
 */
export function RoomShell({
  reconnecting = false,
  children,
  toasts,
  eventLog,
  showEventLog,
  onCloseEventLog,
  eventLogTitle = 'Event Log',
  eventLogVariant = 'overlay',
  eventLogPosition = 'right',
  showInlineEventLogClose = false,
  showChat,
  chatMessages,
  onSendChat,
  onCloseChat,
  localSenderId,
  localSenderRole,
  toastTone = 'default',
  toastPosition = 'bottom',
}: Props) {
  const reversedEventLog = [...eventLog].reverse();

  return (
    <>
      {reconnecting && (
        <div
          role="status"
          className="fixed top-2 left-1/2 -translate-x-1/2 z-[60] bg-amber-900/95 text-amber-100 border border-amber-500 px-4 py-1.5 rounded-full text-sm font-semibold shadow-lg"
        >
          Reconnecting...
        </div>
      )}

      {toasts.length > 0 && (
        <div className={TOAST_POSITION_CLASSES[toastPosition]}>
          {toasts.map(t => (
            <div
              key={t.id}
              className={`${TOAST_TONE_CLASSES[toastTone]} border px-4 py-3 rounded-xl shadow-2xl animate-fade-in-up break-words`}
            >
              {t.msg}
            </div>
          ))}
        </div>
      )}

      {children}

      {showEventLog && eventLogVariant === 'overlay' && (
        <div
          className={`${OVERLAY_POSITION_CLASSES[eventLogPosition]} bg-gray-900/95 backdrop-blur border border-gray-600 rounded-xl shadow-2xl z-40 flex flex-col overflow-hidden animate-fade-in-up`}
        >
          <div className="bg-gray-800 p-3 border-b border-gray-700 flex justify-between items-center">
            <h3 className="font-bold text-gray-200">{eventLogTitle}</h3>
            <button
              type="button"
              aria-label="Close event log"
              onClick={onCloseEventLog}
              className="text-gray-400 hover:text-white text-xl leading-none"
            >
              &times;
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-2 flex flex-col-reverse">
            {reversedEventLog.length === 0 ? (
              <p className="text-gray-500 text-sm text-center my-4">No events yet.</p>
            ) : (
              reversedEventLog.map(ev => (
                <div key={ev.id} className="text-sm border-b border-gray-800 pb-2">
                  <span className="text-gray-500 text-xs mr-2">[{ev.time}]</span>
                  <span className="text-gray-300">{ev.msg}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {showEventLog && eventLogVariant === 'inline' && (
        <div className="bg-gray-800 border border-gray-700 rounded-2xl p-4 max-h-60 overflow-y-auto text-xs">
          <div className="flex justify-between items-center mb-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-400">{eventLogTitle}</h3>
            {showInlineEventLogClose && (
              <button
                type="button"
                onClick={onCloseEventLog}
                className="text-gray-400 hover:text-white"
              >
                &times;
              </button>
            )}
          </div>
          {reversedEventLog.length === 0 ? (
            <p className="text-gray-500">No events yet.</p>
          ) : (
            <div className="space-y-1 text-gray-300">
              {reversedEventLog.map(entry => (
                <div key={entry.id}>
                  <span className="text-gray-500 font-mono mr-2">[{entry.time}]</span>
                  {entry.msg}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {showChat && (
        <RoomChat
          messages={chatMessages}
          onSend={onSendChat}
          onClose={onCloseChat}
          localSenderId={localSenderId}
          localSenderRole={localSenderRole}
        />
      )}
    </>
  );
}
