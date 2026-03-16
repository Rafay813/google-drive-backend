const axios = require('axios');
const { google } = require('googleapis');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');
const { createError } = require('../utils/errorHandler');
const config = require('../config/env.js');

// ─── OAuth2 Client ─────────────────────────────────────────────────────────────

const getOAuthClient = () => {
  if (!config.googleClientId || !config.googleClientSecret || !config.googleRefreshToken) {
    return null;
  }
  const oauth2Client = new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    'urn:ietf:wg:oauth:2.0:oob'
  );
  oauth2Client.setCredentials({ refresh_token: config.googleRefreshToken });
  return oauth2Client;
};

// ─── Helpers ───────────────────────────────────────────────────────────────────

const createClient = () => {
  const jar = new CookieJar();
  return wrapper(axios.create({ jar }));
};

const isHTML = (contentType = '') => contentType.includes('text/html');

const isLoginPage = (html = '') =>
  html.includes('ServiceLogin') ||
  html.includes('accounts.google.com/signin') ||
  html.includes('hiddenPassword') ||
  html.includes('Sign in - Google Accounts');

const extractAllFormInputs = (html = '') => {
  const params = {};
  const re = /<input[^>]+>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    const tag = match[0];
    const nameM = tag.match(/name=["']([^"']+)["']/i);
    const valueM = tag.match(/value=["']([^"']*)["']/i);
    if (nameM?.[1]) params[nameM[1]] = valueM?.[1] ?? '';
  }
  return params;
};

const extractConfirmToken = (html = '') => {
  const patterns = [
    /[?&]confirm=([0-9A-Za-z_-]+)/,
    /name=["']confirm["']\s+value=["']([^"']+)["']/i,
    /value=["']([^"']+)["']\s+name=["']confirm["']/i,
    /&amp;confirm=([0-9A-Za-z_-]+)/,
    /"confirm"\s*:\s*"([^"]+)"/,
    /confirm=([^&"'\s<>]+)/,
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m?.[1] && m[1] !== 'undefined') return m[1];
  }
  return 't';
};

const extractUUID = (html = '') => {
  const patterns = [
    /[?&]uuid=([0-9A-Za-z_-]+)/,
    /"uuid"\s*:\s*"([^"]+)"/,
    /uuid=([^&"'\s<>]+)/,
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m?.[1]) return m[1];
  }
  return '';
};

// ─── Method 0: OAuth2 (Best — authenticates as you) ───────────────────────────

const tryOAuth2 = async (fileId) => {
  const auth = getOAuthClient();
  if (!auth) {
    console.log('⏭️  Method 0: OAuth2 skipped (no credentials in .env)');
    return null;
  }

  try {
    console.log('🔄 Method 0: OAuth2 authenticated download...');
    const drive = google.drive({ version: 'v3', auth });

    const res = await drive.files.get(
      { fileId, alt: 'media' },
      { responseType: 'stream' }
    );

    console.log(`✅ Method 0 OAuth2 success!`);
    return { stream: res.data, headers: res.headers };
  } catch (err) {
    console.log(`❌ Method 0 OAuth2 error: ${err.message}`);
  }

  return null;
};

// ─── Method 1: API Key ─────────────────────────────────────────────────────────

const tryApiKey = async (fileId) => {
  if (!config.googleApiKey) return null;

  try {
    console.log('🔄 Method 1: Google Drive API key...');
    const res = await axios.get(
      `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${config.googleApiKey}`,
      {
        maxRedirects: 10,
        timeout: 60000,
        responseType: 'stream',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' },
      }
    );
    if (!isHTML(res.headers['content-type'])) {
      console.log(`✅ Method 1 success!`);
      return { stream: res.data, headers: res.headers };
    }
    res.data.destroy();
    console.log('❌ Method 1 returned HTML');
  } catch (err) {
    console.log(`❌ Method 1 error: ${err.response?.data?.error?.message || err.message}`);
  }

  return null;
};

// ─── Method 2: usercontent confirmation flow ───────────────────────────────────

const tryUContentDownload = async (fileId) => {
  try {
    console.log('🔄 Method 2: usercontent confirmation flow...');
    const client = createClient();
    const BASE = 'https://drive.usercontent.google.com';
    const initUrl = `${BASE}/download?id=${fileId}&export=download&authuser=0`;

    const initRes = await client.get(initUrl, {
      maxRedirects: 5,
      timeout: 30000,
      responseType: 'text',
      validateStatus: (s) => s < 500,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,*/*',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    const ct = initRes.headers['content-type'] || '';
    const html = typeof initRes.data === 'string' ? initRes.data : '';

    if (!isHTML(ct)) {
      const fileRes = await client.get(initUrl, { maxRedirects: 10, timeout: 0, responseType: 'stream' });
      console.log('✅ Method 2 direct!');
      return { stream: fileRes.data, headers: fileRes.headers };
    }

    if (isLoginPage(html)) { console.log('❌ Method 2: Login page'); return null; }

    const formInputs = extractAllFormInputs(html);
    const confirm = formInputs.confirm || extractConfirmToken(html);
    const uuid = formInputs.uuid || extractUUID(html);
    const id = formInputs.id || fileId;
    const exportType = formInputs.export || 'download';
    const authuser = formInputs.authuser || '0';

    let downloadUrl = `${BASE}/download?id=${id}&export=${exportType}&authuser=${authuser}&confirm=${confirm}`;
    if (uuid) downloadUrl += `&uuid=${uuid}`;

    const fileRes = await client.get(downloadUrl, {
      maxRedirects: 10, timeout: 0, responseType: 'stream',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        Referer: initUrl, Accept: '*/*',
      },
    });

    const fileType = fileRes.headers['content-type'] || '';
    if (!isHTML(fileType)) { console.log(`✅ Method 2 success!`); return { stream: fileRes.data, headers: fileRes.headers }; }

    fileRes.data.destroy();
    console.log('❌ Method 2: Still HTML after confirmation');
  } catch (err) {
    console.log(`❌ Method 2 error: ${err.message}`);
  }
  return null;
};

// ─── Method 3: drive.google.com/uc ────────────────────────────────────────────

const tryUCEndpoint = async (fileId) => {
  try {
    console.log('🔄 Method 3: drive.google.com/uc endpoint...');
    const client = createClient();
    const initUrl = `https://drive.google.com/uc?id=${fileId}&export=download`;

    const initRes = await client.get(initUrl, {
      maxRedirects: 5, timeout: 30000, responseType: 'text',
      validateStatus: (s) => s < 500,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,*/*',
      },
    });

    const ct = initRes.headers['content-type'] || '';
    const html = typeof initRes.data === 'string' ? initRes.data : '';

    if (!isHTML(ct)) {
      const fileRes = await client.get(initUrl, { maxRedirects: 10, timeout: 0, responseType: 'stream' });
      console.log('✅ Method 3 direct!');
      return { stream: fileRes.data, headers: fileRes.headers };
    }

    if (isLoginPage(html)) { console.log('❌ Method 3: Login page'); return null; }

    const confirm = extractConfirmToken(html);
    const uuid = extractUUID(html);

    let confirmedUrl = `https://drive.google.com/uc?id=${fileId}&export=download&confirm=${confirm}`;
    if (uuid) confirmedUrl += `&uuid=${uuid}`;

    const fileRes = await client.get(confirmedUrl, {
      maxRedirects: 10, timeout: 0, responseType: 'stream',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
        Referer: 'https://drive.google.com/', Accept: '*/*',
      },
    });

    const fileType = fileRes.headers['content-type'] || '';
    if (!isHTML(fileType)) { console.log(`✅ Method 3 success!`); return { stream: fileRes.data, headers: fileRes.headers }; }

    fileRes.data.destroy();
    console.log('❌ Method 3: Still HTML');
  } catch (err) {
    console.log(`❌ Method 3 error: ${err.message}`);
  }
  return null;
};

// ─── Method 4: Direct URL variations ──────────────────────────────────────────

const tryDirectURLs = async (fileId) => {
  console.log('🔄 Method 4: Direct URL variations...');
  const urls = [
    `https://drive.usercontent.google.com/download?id=${fileId}&export=download&authuser=0&confirm=t`,
    `https://drive.google.com/uc?export=download&id=${fileId}&confirm=t`,
    `https://drive.usercontent.google.com/u/0/uc?id=${fileId}&export=download&confirm=t`,
    `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`,
  ];

  for (const url of urls) {
    try {
      console.log(`🔄 Trying: ${url}`);
      const client = createClient();
      const fileRes = await client.get(url, {
        maxRedirects: 10, timeout: 60000, responseType: 'stream',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
      });
      const fileType = fileRes.headers['content-type'] || '';
      if (!isHTML(fileType)) { console.log(`✅ Method 4 success!`); return { stream: fileRes.data, headers: fileRes.headers }; }
      fileRes.data.destroy();
      console.log(`❌ Still HTML: ${url}`);
    } catch (err) {
      console.log(`❌ URL failed: ${err.message}`);
    }
  }
  return null;
};

// ─── Public API ────────────────────────────────────────────────────────────────

const getDriveFileStream = async (fileId) => {
  console.log(`\n🔍 Getting stream for: ${fileId}`);

  const result =
    (await tryOAuth2(fileId)) ||
    (await tryApiKey(fileId)) ||
    (await tryUContentDownload(fileId)) ||
    (await tryUCEndpoint(fileId)) ||
    (await tryDirectURLs(fileId));

  if (result) return result;

  throw createError(
    'Google Drive blocked this download. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REFRESH_TOKEN to your .env for reliable downloads.',
    400
  );
};

const getDriveFileMetadata = async (fileId) => {
  try {
    // Try OAuth2 metadata first
    const auth = getOAuthClient();
    if (auth) {
      try {
        const drive = google.drive({ version: 'v3', auth });
        const metaRes = await drive.files.get({
          fileId,
          fields: 'name,size,mimeType',
        });
        if (metaRes.data) {
          console.log(`📁 OAuth2 metadata: ${metaRes.data.name}`);
          return {
            filename: metaRes.data.name || `file_${fileId}`,
            size: parseInt(metaRes.data.size || 0),
            mimeType: metaRes.data.mimeType || 'application/octet-stream',
          };
        }
      } catch (e) {
        console.log(`⚠️ OAuth2 metadata failed: ${e.message}`);
      }
    }

    // Try API key metadata
    if (config.googleApiKey) {
      try {
        const metaRes = await axios.get(
          `https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,size,mimeType&key=${config.googleApiKey}`,
          { timeout: 15000 }
        );
        if (metaRes.data && !metaRes.data.error) {
          console.log(`📁 API key metadata: ${metaRes.data.name}`);
          return {
            filename: metaRes.data.name || `file_${fileId}`,
            size: parseInt(metaRes.data.size || 0),
            mimeType: metaRes.data.mimeType || 'application/octet-stream',
          };
        }
      } catch (e) {
        console.log(`⚠️ API metadata failed: ${e.message}`);
      }
    }

    // Fallback: read from stream headers
    const { stream, headers } = await getDriveFileStream(fileId);
    stream.destroy();

    const contentDisposition = headers['content-disposition'] || '';
    const contentLength = headers['content-length'] || 0;
    let contentType = headers['content-type'] || 'application/octet-stream';
    if (isHTML(contentType)) contentType = 'application/octet-stream';

    let filename = `file_${fileId}`;
    const nameMatch = contentDisposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';\n]+)["']?/i);
    if (nameMatch?.[1]) filename = decodeURIComponent(nameMatch[1].trim());

    return {
      filename,
      size: parseInt(contentLength, 10),
      mimeType: contentType.split(';')[0].trim(),
    };
  } catch (err) {
    if (err.statusCode) throw err;
    throw createError(`Failed to fetch metadata: ${err.message}`, 400);
  }
};

module.exports = { getDriveFileStream, getDriveFileMetadata };