const tls = require('tls');

function decodeBase64Url(str) {
  const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function encodeBase64Url(str) {
  return Buffer.from(String(str || ''), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function extractBodyFromPayload(payload) {
  if (!payload) return '';
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (Array.isArray(payload.parts)) {
    const plain = payload.parts.find((p) => p.mimeType === 'text/plain' && p.body?.data);
    if (plain) return decodeBase64Url(plain.body.data);
    const html = payload.parts.find((p) => p.mimeType === 'text/html' && p.body?.data);
    if (html) return decodeBase64Url(html.body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    for (const part of payload.parts) {
      const nested = extractBodyFromPayload(part);
      if (nested) return nested;
    }
  }
  return '';
}

async function gmailApiList(accessToken, query = '', maxResults = 10) {
  const q = query ? `&q=${encodeURIComponent(query)}` : '';
  const listResp = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${Math.min(20, Math.max(1, maxResults))}${q}`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000) }
  );
  const listData = await listResp.json().catch(() => ({}));
  if (!listResp.ok) throw new Error(listData?.error?.message || `Gmail API error ${listResp.status}`);
  const ids = (listData.messages || []).map((m) => m.id);
  const items = [];
  for (const id of ids.slice(0, maxResults)) {
    const msgResp = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
      { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) }
    );
    const msg = await msgResp.json().catch(() => ({}));
    if (!msgResp.ok) continue;
    const headers = msg.payload?.headers || [];
    const getH = (n) => headers.find((h) => h.name?.toLowerCase() === n)?.value || '';
    items.push({
      id: msg.id,
      threadId: msg.threadId,
      from: getH('from'),
      subject: getH('subject') || '(No Subject)',
      date: getH('date'),
      snippet: msg.snippet || ''
    });
  }
  return items;
}

async function gmailApiRead(accessToken, messageId) {
  const resp = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
    { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000) }
  );
  const msg = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(msg?.error?.message || `Gmail read error ${resp.status}`);
  const headers = msg.payload?.headers || [];
  const getH = (n) => headers.find((h) => h.name?.toLowerCase() === n)?.value || '';
  return {
    id: msg.id,
    from: getH('from'),
    to: getH('to'),
    subject: getH('subject') || '(No Subject)',
    date: getH('date'),
    body: extractBodyFromPayload(msg.payload).slice(0, 8000) || msg.snippet || ''
  };
}

async function gmailApiSend(accessToken, fromEmail, { to, subject, body }) {
  const rawMime = [
    fromEmail ? `From: ${fromEmail}` : '',
    `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(String(subject || ''), 'utf8').toString('base64')}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    String(body || '')
  ].filter((l, i) => l !== '' || i >= 4).join('\r\n');

  const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ raw: encodeBase64Url(rawMime) }),
    signal: AbortSignal.timeout(12000)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data?.error?.message || `Gmail send failed (${resp.status})`);
  return { ok: true, id: data.id };
}

function smtpSendGmail(gmailEmail, appPassword, { to, subject, body }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(465, 'smtp.gmail.com', { servername: 'smtp.gmail.com' }, () => {});
    socket.setTimeout(15000);
    let step = 0;
    let buffer = '';
    const cleanPass = String(appPassword || '').replace(/\s+/g, '');

    const sendLine = (line) => socket.write(line + '\r\n');

    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('SMTP connection timed out'));
    });
    socket.on('error', (err) => reject(err));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line || /^\d{3}-/.test(line)) continue;
        const code = parseInt(line.slice(0, 3), 10);
        if (code >= 400) {
          socket.destroy();
          return reject(new Error(`Gmail SMTP error: ${line}`));
        }
        if (step === 0 && code === 220) {
          step = 1;
          sendLine('EHLO olc-desktop.local');
        } else if (step === 1 && code === 250) {
          step = 2;
          sendLine('AUTH LOGIN');
        } else if (step === 2 && code === 334) {
          step = 3;
          sendLine(Buffer.from(gmailEmail, 'utf8').toString('base64'));
        } else if (step === 3 && code === 334) {
          step = 4;
          sendLine(Buffer.from(cleanPass, 'utf8').toString('base64'));
        } else if (step === 4 && code === 235) {
          step = 5;
          sendLine(`MAIL FROM:<${gmailEmail}>`);
        } else if (step === 5 && code === 250) {
          step = 6;
          sendLine(`RCPT TO:<${to}>`);
        } else if (step === 6 && code === 250) {
          step = 7;
          sendLine('DATA');
        } else if (step === 7 && code === 354) {
          step = 8;
          const msg = [
            `From: <${gmailEmail}>`,
            `To: <${to}>`,
            `Subject: =?UTF-8?B?${Buffer.from(String(subject || ''), 'utf8').toString('base64')}?=`,
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=UTF-8',
            '',
            String(body || '').replace(/\r?\n\./g, '\r\n..'),
            '.'
          ].join('\r\n');
          sendLine(msg);
        } else if (step === 8 && code === 250) {
          step = 9;
          sendLine('QUIT');
          socket.end();
          resolve({ ok: true });
        }
      }
    });
  });
}

function imapRequest(gmailEmail, appPassword, commandsBuilder) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(993, 'imap.gmail.com', { servername: 'imap.gmail.com' }, () => {});
    socket.setTimeout(15000);
    const cleanPass = String(appPassword || '').replace(/\s+/g, '');
    let tagCounter = 1;
    let currentTag = '';
    let acc = '';
    let queue = [];
    let activeResolve = null;

    const sendCmd = (cmd) => {
      currentTag = `A${tagCounter++}`;
      acc = '';
      socket.write(`${currentTag} ${cmd}\r\n`);
      return new Promise((res) => { activeResolve = res; });
    };

    socket.on('timeout', () => {
      socket.destroy();
      reject(new Error('IMAP connection timed out'));
    });
    socket.on('error', (err) => reject(err));
    socket.on('data', (chunk) => {
      acc += chunk.toString('utf8');
      if (currentTag && acc.includes(`${currentTag} OK`)) {
        const res = activeResolve;
        const out = acc;
        currentTag = '';
        activeResolve = null;
        if (res) res({ ok: true, raw: out });
      } else if (currentTag && (acc.includes(`${currentTag} NO`) || acc.includes(`${currentTag} BAD`))) {
        const out = acc;
        socket.destroy();
        reject(new Error(`Gmail IMAP error: ${out.split('\r\n').find((l) => l.startsWith(currentTag)) || 'Auth/command failed'}`));
      }
    });

    socket.once('data', async () => {
      try {
        await sendCmd(`LOGIN "${gmailEmail.replace(/"/g, '')}" "${cleanPass.replace(/"/g, '')}"`);
        await sendCmd('SELECT INBOX');
        const result = await commandsBuilder(sendCmd);
        await sendCmd('LOGOUT').catch(() => {});
        socket.end();
        resolve(result);
      } catch (err) {
        socket.destroy();
        reject(err);
      }
    });
  });
}

async function imapListGmail(gmailEmail, appPassword, maxResults = 10, query = '') {
  return imapRequest(gmailEmail, appPassword, async (sendCmd) => {
    const cleanQ = String(query || '').replace(/"/g, '').trim();
    const searchCmd = cleanQ ? `SEARCH OR SUBJECT "${cleanQ}" FROM "${cleanQ}"` : 'SEARCH ALL';
    const search = await sendCmd(searchCmd);
    const match = search.raw.match(/\* SEARCH ([^\r\n]+)/);
    const nums = match ? match[1].trim().split(/\s+/).filter(Boolean) : [];
    const recent = nums.slice(-maxResults).reverse();
    const items = [];
    for (const num of recent) {
      const fetched = await sendCmd(`FETCH ${num} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)] BODY.PEEK[TEXT]<0.240>)`);
      const raw = fetched.raw;
      const from = (raw.match(/^From:\s*(.+)$/im) || [])[1]?.trim() || '';
      const subject = (raw.match(/^Subject:\s*(.+)$/im) || [])[1]?.trim() || '(No Subject)';
      const date = (raw.match(/^Date:\s*(.+)$/im) || [])[1]?.trim() || '';
      const snippetPart = raw.split(/\r\n\r\n/).slice(1).join(' ').replace(/\r?\n/g, ' ').replace(/A\d+ OK.*$/s, '').trim().slice(0, 160);
      items.push({ id: num, from, subject, date, snippet: snippetPart });
    }
    return items;
  });
}

async function imapReadGmail(gmailEmail, appPassword, messageId) {
  return imapRequest(gmailEmail, appPassword, async (sendCmd) => {
    const fetched = await sendCmd(`FETCH ${String(messageId).replace(/[^\d]/g, '')} (BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)] BODY.PEEK[TEXT]<0.6000>)`);
    const raw = fetched.raw;
    const from = (raw.match(/^From:\s*(.+)$/im) || [])[1]?.trim() || '';
    const to = (raw.match(/^To:\s*(.+)$/im) || [])[1]?.trim() || '';
    const subject = (raw.match(/^Subject:\s*(.+)$/im) || [])[1]?.trim() || '(No Subject)';
    const date = (raw.match(/^Date:\s*(.+)$/im) || [])[1]?.trim() || '';
    const msgIdHeader = (raw.match(/^Message-ID:\s*(.+)$/im) || [])[1]?.trim() || '';
    const body = raw.split(/\r\n\r\n/).slice(1).join('\n\n').replace(/A\d+ OK.*$/s, '').trim();
    return { id: messageId, from, to, subject, date, messageIdHeader, body };
  });
}

async function gmailApiModifyLabels(accessToken, messageId, addLabelIds = [], removeLabelIds = []) {
  const resp = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/modify`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ addLabelIds, removeLabelIds }),
    signal: AbortSignal.timeout(10000)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data?.error?.message || `Gmail modify failed (${resp.status})`);
  return { ok: true, id: data.id, labelIds: data.labelIds };
}

async function gmailApiTrash(accessToken, messageId) {
  const resp = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/trash`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10000)
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data?.error?.message || `Gmail trash failed (${resp.status})`);
  return { ok: true, id: data.id };
}

async function listEmails(gmailCreds, query = '', maxResults = 10) {
  if (!gmailCreds) throw new Error('Gmail is not connected.');
  if (gmailCreds.accessToken) {
    return gmailApiList(gmailCreds.accessToken, query, maxResults);
  }
  if (gmailCreds.gmailEmail && gmailCreds.appPassword) {
    return imapListGmail(gmailCreds.gmailEmail, gmailCreds.appPassword, maxResults, query);
  }
  throw new Error('Gmail credentials incomplete.');
}

async function readEmail(gmailCreds, messageId) {
  if (!gmailCreds) throw new Error('Gmail is not connected.');
  if (gmailCreds.accessToken) {
    return gmailApiRead(gmailCreds.accessToken, messageId);
  }
  if (gmailCreds.gmailEmail && gmailCreds.appPassword) {
    return imapReadGmail(gmailCreds.gmailEmail, gmailCreds.appPassword, messageId);
  }
  throw new Error('Gmail credentials incomplete.');
}

async function sendEmail(gmailCreds, { to, subject, body }) {
  if (!gmailCreds) throw new Error('Gmail is not connected.');
  if (!to) throw new Error('Recipient "to" email is required.');
  if (gmailCreds.accessToken) {
    return gmailApiSend(gmailCreds.accessToken, gmailCreds.gmailEmail, { to, subject, body });
  }
  if (gmailCreds.gmailEmail && gmailCreds.appPassword) {
    return smtpSendGmail(gmailCreds.gmailEmail, gmailCreds.appPassword, { to, subject, body });
  }
  throw new Error('Gmail credentials incomplete.');
}

async function replyEmail(gmailCreds, { messageId, body }) {
  if (!gmailCreds) throw new Error('Gmail is not connected.');
  const orig = await readEmail(gmailCreds, messageId);
  const replyTo = (orig.from.match(/<([^>]+)>/) || [])[1] || orig.from;
  const subj = /^re:/i.test(orig.subject) ? orig.subject : `Re: ${orig.subject}`;
  return sendEmail(gmailCreds, { to: replyTo, subject: subj, body });
}

async function trashEmail(gmailCreds, messageId) {
  if (!gmailCreds) throw new Error('Gmail is not connected.');
  if (gmailCreds.accessToken) {
    return gmailApiTrash(gmailCreds.accessToken, messageId);
  }
  if (gmailCreds.gmailEmail && gmailCreds.appPassword) {
    const num = String(messageId).replace(/[^\d]/g, '');
    return imapRequest(gmailCreds.gmailEmail, gmailCreds.appPassword, async (sendCmd) => {
      await sendCmd(`STORE ${num} +FLAGS (\\Deleted)`);
      await sendCmd('EXPUNGE');
      return { ok: true, id: messageId };
    });
  }
  throw new Error('Gmail credentials incomplete.');
}

async function markEmail(gmailCreds, messageId, { read, starred } = {}) {
  if (!gmailCreds) throw new Error('Gmail is not connected.');
  if (gmailCreds.accessToken) {
    const add = [];
    const remove = [];
    if (read === true) remove.push('UNREAD');
    if (read === false) add.push('UNREAD');
    if (starred === true) add.push('STARRED');
    if (starred === false) remove.push('STARRED');
    return gmailApiModifyLabels(gmailCreds.accessToken, messageId, add, remove);
  }
  if (gmailCreds.gmailEmail && gmailCreds.appPassword) {
    const num = String(messageId).replace(/[^\d]/g, '');
    return imapRequest(gmailCreds.gmailEmail, gmailCreds.appPassword, async (sendCmd) => {
      if (read === true) await sendCmd(`STORE ${num} +FLAGS (\\Seen)`);
      if (read === false) await sendCmd(`STORE ${num} -FLAGS (\\Seen)`);
      if (starred === true) await sendCmd(`STORE ${num} +FLAGS (\\Flagged)`);
      if (starred === false) await sendCmd(`STORE ${num} -FLAGS (\\Flagged)`);
      return { ok: true, id: messageId };
    });
  }
  throw new Error('Gmail credentials incomplete.');
}

module.exports = {
  listEmails,
  readEmail,
  sendEmail,
  replyEmail,
  trashEmail,
  markEmail
};
