// Transport des messages entre les deux joueurs.

import { CONFIG } from './config.js?v=4';

const SUPABASE_LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
const CONNECT_TIMEOUT_MS = 20000;

export const isOnlineConfigured = () => Boolean(CONFIG.supabaseUrl && CONFIG.supabaseKey);

/** Test sans serveur : relie deux onglets du même navigateur. */
function localTransport(room) {
  const channel = new BroadcastChannel(`tactywar:${room}`);
  return {
    listen(handler) {
      channel.onmessage = (event) => handler(event.data);
    },
    send: (message) => channel.postMessage(message),
    close: () => channel.close(),
  };
}

/** Jeu à distance : simple relais de messages, rien n'est écrit en base. */
async function supabaseTransport(room) {
  const { createClient } = await import(SUPABASE_LIB);
  const client = createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const channel = client.channel(`tactywar:${room}`, { config: { broadcast: { self: false } } });
  let handler = () => {};
  channel.on('broadcast', { event: 'game' }, ({ payload }) => handler(payload));

  // La bibliothèque retente seule après une erreur : on n'abandonne qu'au bout du délai.
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      client.removeChannel(channel);
      reject(new Error('Le serveur de jeu ne répond pas.'));
    }, CONNECT_TIMEOUT_MS);
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        clearTimeout(timeout);
        resolve();
      }
    });
  });

  return {
    listen(next) {
      handler = next;
    },
    send: (message) => channel.send({ type: 'broadcast', event: 'game', payload: message }),
    close: () => client.removeChannel(channel),
  };
}

export const openTransport = async (room) =>
  isOnlineConfigured() ? supabaseTransport(room) : localTransport(room);
