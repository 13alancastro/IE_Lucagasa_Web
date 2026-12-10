'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');
const { backupDatabase, buildBoletinFormSubmitPayload, buildContactFormSubmitPayload, buildFormSubmitPayload, buildPqrsFormSubmitPayload, createCaptchaStore, createDatabase, createServer, postToFormSubmit, sendEmailNotification } = require('../server');

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'solicitudes-'));
const databasePath = path.join(tempDirectory, 'requests.sqlite');
const database = createDatabase(databasePath);
const captchaStore = createCaptchaStore();
const TEST_DOCUMENT_PRICES = {
    'Certificado Académico': 6000,
    'Certificado de Estudios': 6000,
    'Boletín de Notas': 6000,
    'Diploma': 50000
};
const withCaptcha = body => {
    const challenge = captchaStore.issue();
    const price = Object.prototype.hasOwnProperty.call(body, 'price') ? body.price : TEST_DOCUMENT_PRICES[body.document];
    return {
        ...body,
        ...(price !== undefined ? { price } : {}),
        captchaToken: challenge.token,
        captchaAnswer: challenge.answer
    };
};
const server = createServer({
    database,
    captchaStore,
    config: {},
    sendNotification: async () => false,
    rateLimit: { maxRequests: 100, windowMs: 60000 }
});
let baseUrl;

before(async () => {
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    await new Promise(resolve => server.close(resolve));
    database.close();
    fs.rmSync(tempDirectory, { recursive: true, force: true });
});

const validPqrs = {
    requestType: 'Queja',
    name: 'Ana Pérez',
    email: 'ana@example.com',
    phone: '3507696725',
    relationship: 'Estudiante',
    description: 'Descripción suficiente de la queja presentada.',
    website: ''
};

const validRequest = {
    name: '  Ana   Pérez ',
    documentType: 'Cédula de Ciudadanía',
    documentNumber: '12345678',
    studentName: '  Juan   Pérez López ',
    studentDocumentType: 'Tarjeta de Identidad',
    studentDocumentNumber: '123456789',
    studentGrade: 'Quinto',
    studentPhone: '3001234567',
    schoolYear: '2026',
    document: 'Certificado de Estudios',
    email: 'ANA@example.com',
    consent: true,
    paymentReference: '123456',
    paymentConfirmed: true,
    website: ''
};

test('sirve la página y evita exponer archivos del servidor', async () => {
    const home = await fetch(baseUrl);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Solicitud de Documentos/);

    for (const privatePath of ['/server.js', '/.env.example', '/data/requests.sqlite', '/img/%2e%2e%5cserver.js']) {
        const secret = await fetch(`${baseUrl}${privatePath}`);
        assert.equal(secret.status, 404, `${privatePath} debe permanecer privado`);
    }
});

test('guarda una solicitud válida y registra el consentimiento aunque SMTP no esté configurado', async () => {
    const response = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha(validRequest))
    });
    const result = await response.json();
    assert.equal(response.status, 201);
    assert.equal(result.emailSent, false);
    assert.match(result.id, /^[0-9a-f-]{36}$/i);

    const row = database.prepare('SELECT * FROM document_requests WHERE id = ?').get(result.id);
    assert.equal(row.requester_name, 'Ana Pérez');
    assert.equal(row.requester_email, 'ana@example.com');
    assert.equal(row.requester_document_number, '12345678');
    assert.equal(row.student_name, 'Juan Pérez López');
    assert.equal(row.student_document_type, 'Tarjeta de Identidad');
    assert.equal(row.student_document_number, '123456789');
    assert.equal(row.student_grade, 'Quinto');
    assert.equal(row.student_phone, '3001234567');
    assert.equal(row.school_year, '2026');
    assert.equal(row.consent_version, '2026-09-29-v1');
    assert.equal(row.notification_status, 'failed');
    assert.equal(row.status, 'atendido');
    assert.equal(row.document_price, 6000);
});

test('rechaza la solicitud si falta el consentimiento y no guarda datos', async () => {
    const response = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, consent: false }))
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /privacidad/i);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM document_requests').get().count, 1);
});

test('valida los valores permitidos y el formato del correo', async () => {
    for (const change of [
        { document: 'Documento no permitido' },
        { documentNumber: '123' },
        { email: 'correo-inválido' },
        { documentType: 'Pasaporte' }
    ]) {
        const response = await fetch(`${baseUrl}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha({ ...validRequest, ...change }))
        });
        assert.equal(response.status, 400);
    }
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM document_requests').get().count, 1);
});

test('ignora el señuelo automático sin guardar la solicitud', async () => {
    const response = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, website: 'bot' }))
    });
    assert.equal(response.status, 201);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM document_requests').get().count, 1);
});

test('muestra el botón Solicita tu boletín y abre la solicitud con el boletín seleccionado', async () => {
    const home = await (await fetch(baseUrl)).text();
    assert.match(home, /Conozca su Boletín Académico/);
    assert.match(home, /boletin-blank-space/);
    assert.match(home, /Solicita tu boletín/);

    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.match(script, /boletin-submit[\s\S]*?openModal\(\{ document: 'Boletín de Notas' \}\)/);
});

test('muestra el botón Salir del panel en el mismo lugar del login', async () => {
    const home = await (await fetch(baseUrl)).text();
    assert.match(home, /id="hero-admin-login"/);
    assert.match(home, /id="hero-admin-logout"[^>]*hidden>Salir del panel/);

    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.match(script, /hero-admin-logout[\s\S]*?galleryAdminLogout\(\)/);
});

test('incluye filtros y exportación en el panel de solicitudes', async () => {
    const home = await (await fetch(baseUrl)).text();
    assert.match(home, /id="submissions-toolbar"/);
    assert.match(home, /id="submissions-search"/);
    assert.match(home, /id="submissions-status-filter"/);
    assert.match(home, /id="submissions-export"/);
    assert.match(home, /id="submissions-reset"/);

    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.match(script, /exportSubmissionsCsv/);
    assert.match(script, /resetSubmissions/);
    assert.match(script, /submissionMatchesFilters/);
    assert.match(script, /Responder por correo/);
});

test('reinicia la bandeja de solicitudes para pruebas de ensayo', async () => {
    const adminServer = createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        adminServer.once('error', reject);
        adminServer.listen(0, '127.0.0.1', resolve);
    });
    const adminBase = `http://127.0.0.1:${adminServer.address().port}`;
    try {
        const login = await fetch(`${adminBase}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        const token = (await login.json()).token;
        const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

        const unauthenticated = await fetch(`${adminBase}/api/submissions`, { method: 'DELETE' });
        assert.equal(unauthenticated.status, 401);

        const reset = await fetch(`${adminBase}/api/submissions`, { method: 'DELETE', headers: auth });
        assert.equal(reset.status, 200);
        assert.equal((await reset.json()).ok, true);

        for (const table of ['document_requests', 'pqrs_requests', 'contact_messages', 'boletin_requests']) {
            const count = database.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total;
            assert.equal(count, 0);
        }
    } finally {
        await new Promise(resolve => adminServer.close(resolve));
    }
});

test('prepara el aviso SMTP para responder directamente a quien hizo la solicitud', async () => {
    let transportOptions;
    let outgoingMessage;
    const sent = await sendEmailNotification({
        adminEmail: 'secretaria@example.edu.co',
        smtpHost: 'smtp.example.edu.co',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'sitio@example.edu.co',
        smtpPassword: 'test-only',
        mailFrom: 'sitio@example.edu.co'
    }, {
        id: 'request-123',
        name: 'Ana Pérez',
        documentType: 'Cédula de Ciudadanía',
        documentNumber: '12345678',
        document: 'Certificado de Estudios',
        email: 'ana@example.com',
        createdAt: '2026-09-29T12:00:00.000Z'
    }, options => {
        transportOptions = options;
        return { sendMail: async message => { outgoingMessage = message; } };
    });

    assert.equal(sent, true);
    assert.equal(transportOptions.host, 'smtp.example.edu.co');
    assert.equal(transportOptions.requireTLS, true);
    assert.equal(outgoingMessage.to, 'secretaria@example.edu.co');
    assert.equal(outgoingMessage.replyTo, 'ana@example.com');
    assert.match(outgoingMessage.text, /12345678/);
});

test('expone cabeceras de seguridad y protege contra clickjacking y MIME sniffing', async () => {
    const home = await fetch(baseUrl);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.headers.get('x-frame-options'), 'DENY');
    assert.equal(home.headers.get('referrer-policy'), 'same-origin');
    assert.ok(home.headers.get('content-security-policy'));
    assert.ok(home.headers.get('content-security-policy').includes("default-src 'self'"));
    assert.ok(home.headers.get('content-security-policy').includes("worker-src 'self'"));
    const csp = home.headers.get('content-security-policy') || '';
    assert.equal(csp.includes("'unsafe-inline'"), false, 'La CSP no debe permitir script inline (unsafe-inline)');
    assert.ok(csp.includes("script-src 'self' 'sha256-"), 'La CSP debe permitir el script externo y el JSON-LD con hash');
    assert.ok(csp.includes("style-src 'self' https://fonts.googleapis.com"), 'La CSP debe permitir solo estilos externos y Google Fonts');
    assert.equal(home.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
    assert.ok(home.headers.get('permissions-policy'));

    const html = await home.text();
    assert.equal(/\bon[a-z]+\s*=/.test(html), false, 'No debe existir ningún manejador inline (onclick=, onsubmit=, etc.)');
    assert.equal(/<style[\s>]/.test(html), false, 'No debe existir bloques <style> inline');
    assert.equal(/style\s*=\s*["'{]/.test(html), false, 'No debe existir estilo inline (style="...")');
});

test('rechaza métodos no permitidos en la API y rutas desconocidas', async () => {
    const getResponse = await fetch(`${baseUrl}/api/document-requests`);
    assert.equal(getResponse.status, 405);
    assert.equal(getResponse.headers.get('allow'), 'POST');

    const unknown = await fetch(`${baseUrl}/api/consultas-internas`);
    assert.equal(unknown.status, 404);
});

test('bloquea intentos de path traversal y acceso a archivos privados', async () => {
    const traversal = await fetch(`${baseUrl}/%2e%2e%2fserver.js`);
    assert.equal(traversal.status, 404);

    const traversalBackslash = await fetch(`${baseUrl}/img/%2e%2e%5cserver.js`);
    assert.equal(traversalBackslash.status, 404);

    const privateFile = await fetch(`${baseUrl}/data/document-requests.sqlite`);
    assert.equal(privateFile.status, 404);
});

test('rechaza contenido con tipos de media no permitidos y JSON inválido', async () => {
    const wrongType = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ name: 'Hacker' })
    });
    assert.equal(wrongType.status, 415);

    const invalidJson = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'no-es-un-json'
    });
    assert.equal(invalidJson.status, 400);
});

test('rechaza solicitudes con cuerpo excesivamente grande', async () => {
    const oversized = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, name: 'A'.repeat(20000) }))
    });
    assert.equal(oversized.status, 413);
});

test('aplica rate limiting a las solicitudes de la API', async () => {
    const limitedServer = createServer({
        database,
        captchaStore,
        config: {},
        sendNotification: async () => false,
        rateLimit: { maxRequests: 2, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        limitedServer.once('error', reject);
        limitedServer.listen(0, '127.0.0.1', resolve);
    });
    const limitedBaseUrl = `http://127.0.0.1:${limitedServer.address().port}`;

    try {
        const first = await fetch(`${limitedBaseUrl}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha({ ...validRequest, website: 'bot' }))
        });
        const second = await fetch(`${limitedBaseUrl}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha({ ...validRequest, website: 'bot' }))
        });
        const third = await fetch(`${limitedBaseUrl}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha({ ...validRequest, website: 'bot' }))
        });
        assert.equal(first.status, 201);
        assert.equal(second.status, 201);
        assert.equal(third.status, 429);
    } finally {
        await new Promise(resolve => limitedServer.close(resolve));
    }
});

test('exige la contraseña de administrador para subir álbumes a la galería', async () => {
    const adminServer = createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 50, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        adminServer.once('error', reject);
        adminServer.listen(0, '127.0.0.1', resolve);
    });
    const adminBaseUrl = `http://127.0.0.1:${adminServer.address().port}`;

    try {
        const wrongPassword = await fetch(`${adminBaseUrl}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'incorrecta' })
        });
        assert.equal(wrongPassword.status, 401);

        const login = await fetch(`${adminBaseUrl}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        const loginResult = await login.json();
        assert.equal(login.status, 200);
        assert.equal(typeof loginResult.token, 'string');
        assert.match(login.headers.get('set-cookie') || '', /HttpOnly/);
        assert.match(login.headers.get('set-cookie') || '', /Path=\/api;/);
        const token = loginResult.token;

        const unauthenticated = await fetch(`${adminBaseUrl}/api/gallery/albums`);
        assert.equal(unauthenticated.status, 401);

        const unauthorizedUpload = await fetch(`${adminBaseUrl}/api/gallery/albums`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-invalido' },
            body: JSON.stringify({ album: { title: 'A', teacher: 'B', category: 'fotos' }, files: [] })
        });
        assert.equal(unauthorizedUpload.status, 401);

        const invalidAlbum = await fetch(`${adminBaseUrl}/api/gallery/albums`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ album: { title: '', teacher: '', category: 'fotos' }, files: [] })
        });
        assert.equal(invalidAlbum.status, 400);
    } finally {
        await new Promise(resolve => adminServer.close(resolve));
    }
});

test('permite a un administrador autenticado publicar y listar noticias', async () => {
    const newsServer = createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 50, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        newsServer.once('error', reject);
        newsServer.listen(0, '127.0.0.1', resolve);
    });
    const newsBaseUrl = `http://127.0.0.1:${newsServer.address().port}`;

    try {
        const login = await fetch(`${newsBaseUrl}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        const loginResult = await login.json();
        assert.equal(login.status, 200);
        const token = loginResult.token;

        const unauthenticatedNews = await fetch(`${newsBaseUrl}/api/news`);
        assert.equal(unauthenticatedNews.status, 401);

        const publish = await fetch(`${newsBaseUrl}/api/news`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ title: 'Noticia de prueba', date: '2026-11-24', category: 'Académico', summary: 'Resumen de prueba.' })
        });
        assert.equal(publish.status, 201);

        const list = await fetch(`${newsBaseUrl}/api/news`, { headers: { Authorization: `Bearer ${token}` } });
        const listResult = await list.json();
        assert.equal(list.status, 200);
        assert.ok(Array.isArray(listResult.news));
        assert.equal(listResult.news.length, 1);
        assert.equal(listResult.news[0].title, 'Noticia de prueba');
    } finally {
        await new Promise(resolve => newsServer.close(resolve));
    }
});

test('limita los intentos de inicio de sesión del administrador', async () => {
    const bruteServer = createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 3, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        bruteServer.once('error', reject);
        bruteServer.listen(0, '127.0.0.1', resolve);
    });
    const bruteBaseUrl = `http://127.0.0.1:${bruteServer.address().port}`;

    try {
        const attempts = [];
        for (let i = 0; i < 4; i += 1) {
            const response = await fetch(`${bruteBaseUrl}/api/gallery/auth`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password: 'intento-' + i })
            });
            attempts.push(response.status);
        }
        assert.deepEqual(attempts, [401, 401, 401, 429]);
    } finally {
        await new Promise(resolve => bruteServer.close(resolve));
    }
});

test('permite solicitudes con cédula de ciudadanía o cédula de extranjería', async () => {
    const response = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, documentType: 'Cédula de Extranjería' }))
    });
    assert.equal(response.status, 201);
});

test('cierra la sesión del administrador al usar el endpoint de logout', async () => {
    const logoutServer = createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 50, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        logoutServer.once('error', reject);
        logoutServer.listen(0, '127.0.0.1', resolve);
    });
    const logoutBaseUrl = `http://127.0.0.1:${logoutServer.address().port}`;

    try {
        const login = await fetch(`${logoutBaseUrl}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        const loginResult = await login.json();
        const token = loginResult.token;

        const logout = await fetch(`${logoutBaseUrl}/api/gallery/logout`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` }
        });
        assert.equal(logout.status, 200);

        const afterLogout = await fetch(`${logoutBaseUrl}/api/gallery/albums`, { headers: { Authorization: `Bearer ${token}` } });
        assert.equal(afterLogout.status, 401);
    } finally {
        await new Promise(resolve => logoutServer.close(resolve));
    }
});

test('sirve los archivos de SEO y PWA sin exponer archivos privados', async () => {
    for (const asset of ['/robots.txt', '/sitemap.xml', '/manifest.webmanifest', '/img/favicon.svg']) {
        const response = await fetch(`${baseUrl}${asset}`);
        assert.equal(response.status, 200, `${asset} debe estar disponible`);
    }
    const manifest = await (await fetch(`${baseUrl}/manifest.webmanifest`)).json();
    assert.equal(manifest.short_name, 'Lucagasa');
    const robots = await (await fetch(`${baseUrl}/robots.txt`)).text();
    assert.match(robots, /Sitemap:/);
});

test('permite CORS solo a los orígenes configurados del frontend', async () => {
    const corsServer = createServer({
        database,
        captchaStore,
        config: { corsOrigins: ['http://127.0.0.1:8080'] },
        sendNotification: async () => false
    });
    await new Promise((resolve, reject) => {
        corsServer.once('error', reject);
        corsServer.listen(0, '127.0.0.1', resolve);
    });
    const corsBase = `http://127.0.0.1:${corsServer.address().port}`;
    try {
        const preflight = await fetch(`${corsBase}/api/news`, {
            method: 'OPTIONS',
            headers: { Origin: 'http://127.0.0.1:8080', 'Access-Control-Request-Method': 'GET' }
        });
        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://127.0.0.1:8080');
        assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');

        const denied = await fetch(`${corsBase}/api/news`, {
            method: 'OPTIONS',
            headers: { Origin: 'http://sitio-malicioso.example' }
        });
        assert.equal(denied.status, 403);
    } finally {
        await new Promise(resolve => corsServer.close(resolve));
    }
});

test('el frontend reenvía /api/* al backend cuando está configurado', async () => {
    const backend = createServer({
        database,
        captchaStore,
        config: {},
        serveStatic: false,
        sendNotification: async () => false
    });
    await new Promise((resolve, reject) => {
        backend.once('error', reject);
        backend.listen(0, '127.0.0.1', resolve);
    });
    const backendUrl = `http://127.0.0.1:${backend.address().port}`;
    const frontend = createServer({
        database,
        captchaStore,
        config: {},
        api: false,
        apiProxyTarget: backendUrl
    });
    await new Promise((resolve, reject) => {
        frontend.once('error', reject);
        frontend.listen(0, '127.0.0.1', resolve);
    });
    try {
        const proxied = await fetch(`http://127.0.0.1:${frontend.address().port}/api/gallery/albums`);
        assert.equal(proxied.status, 401, 'la petición debe llegar al backend y exigir autenticación');
    } finally {
        await new Promise(resolve => frontend.close(resolve));
        await new Promise(resolve => backend.close(resolve));
    }
});

test('acepta diploma como documento solicitado y muestra las tarifas y los datos de pago', async () => {
    const response = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, document: 'Diploma' }))
    });
    assert.equal(response.status, 201);

    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.match(script, /\/api\/document-prices/);
    assert.doesNotMatch(script, /Certificado Académico: <strong>\$6\.000/);
    assert.doesNotMatch(script, /Diploma: <strong>\$50\.000/);
    assert.match(script, /Banco Agrario/);
    assert.match(script, /086300028431/);
    assert.match(script, /DIPLOMA_GRADES/);

    const prices = await (await fetch(`${baseUrl}/api/document-prices`)).json();
    const priceMap = Object.fromEntries(prices.documents.map(doc => [doc.name, doc.price]));
    assert.equal(priceMap['Certificado Académico'], 6000);
    assert.equal(priceMap['Diploma'], 50000);
});

test('solo permite Preescolar, Quinto y Once cuando se solicita diploma', async () => {
    for (const studentGrade of ['Preescolar', 'Quinto', 'Once']) {
        const response = await fetch(`${baseUrl}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha({ ...validRequest, document: 'Diploma', studentGrade }))
        });
        assert.equal(response.status, 201, `el diploma debe aceptar ${studentGrade}`);
    }

    for (const studentGrade of ['Primero', 'Tercero', 'Sexto', 'Décimo', 'Aceleración del Aprendizaje']) {
        const response = await fetch(`${baseUrl}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha({ ...validRequest, document: 'Diploma', studentGrade }))
        });
        assert.equal(response.status, 400, `el diploma no debe aceptar ${studentGrade}`);
    }

    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.match(script, /DIPLOMA_GRADES = Object\.freeze\(\['Preescolar', 'Quinto', 'Once'\]\)/);
    assert.match(script, /Grado del cual se entrega el diploma/);
});

test('rechaza documentos no permitidos (incluidos Paz y Salvo y Constancia de Matrícula)', async () => {
    for (const document of ['Documento inexistente', 'Paz y Salvo', 'Constancia de Matrícula']) {
        const response = await fetch(`${baseUrl}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha({ ...validRequest, document }))
        });
        assert.equal(response.status, 400, `${document} debe ser rechazado`);
    }
});

test('rechaza texto con etiquetas HTML o código JavaScript en los formularios', async () => {
    const malicious = [
        { name: '<script>alert(1)</script>' },
        { name: 'Ana<img src=x onerror=alert(1)>' },
        { document: 'javascript:alert(1)' },
        { name: 'javascript:alert(1)' }
    ];
    for (const change of malicious) {
        const response = await fetch(`${baseUrl}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha({ ...validRequest, ...change }))
        });
        assert.equal(response.status, 400, `${JSON.stringify(change)} debe ser rechazado`);
    }
});

test('un administrador puede renombrar álbumes, agregar y eliminar archivos', async () => {
    const adminServer = createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        adminServer.once('error', reject);
        adminServer.listen(0, '127.0.0.1', resolve);
    });
    const adminBase = `http://127.0.0.1:${adminServer.address().port}`;
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
    let albumId = null;
    try {
        const login = await fetch(`${adminBase}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        const token = (await login.json()).token;
        const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

        const created = await fetch(`${adminBase}/api/gallery/albums`, {
            method: 'POST',
            headers: auth,
            body: JSON.stringify({
                album: { title: 'Álbum original', teacher: 'María Pérez', category: 'fotos' },
                files: [{ name: 'foto1.png', type: 'image/png', base64: png }]
            })
        });
        assert.equal(created.status, 201);
        albumId = (await created.json()).album.id;

        const renamed = await fetch(`${adminBase}/api/gallery/albums/${albumId}`, {
            method: 'PATCH',
            headers: auth,
            body: JSON.stringify({ title: 'Álbum renombrado' })
        });
        assert.equal(renamed.status, 200);
        assert.equal((await renamed.json()).album.title, 'Álbum renombrado');

        const rejectedTitle = await fetch(`${adminBase}/api/gallery/albums/${albumId}`, {
            method: 'PATCH',
            headers: auth,
            body: JSON.stringify({ title: '<script>alert(1)</script>' })
        });
        assert.equal(rejectedTitle.status, 400);

        const added = await fetch(`${adminBase}/api/gallery/albums/${albumId}/files`, {
            method: 'POST',
            headers: auth,
            body: JSON.stringify({ files: [{ name: 'foto2.png', type: 'image/png', base64: png }] })
        });
        assert.equal(added.status, 200);
        assert.equal((await added.json()).files.length, 2);

        const removed = await fetch(`${adminBase}/api/gallery/albums/${albumId}/files/foto2.png`, {
            method: 'DELETE',
            headers: auth
        });
        assert.equal(removed.status, 200);
        assert.equal((await removed.json()).files.length, 1);

        const publicAlbums = await (await fetch(`${adminBase}/api/gallery/public-albums`)).json();
        assert.ok(publicAlbums.albums.some(album => album.id === albumId));
        const publicFile = await fetch(`${adminBase}/api/gallery/public-albums/${albumId}/files/foto1.png`);
        assert.equal(publicFile.status, 200);

        const deletedAlbum = await fetch(`${adminBase}/api/gallery/albums/${albumId}`, {
            method: 'DELETE',
            headers: auth
        });
        assert.equal(deletedAlbum.status, 200);
        const afterDelete = await (await fetch(`${adminBase}/api/gallery/public-albums`)).json();
        assert.ok(!afterDelete.albums.some(album => album.id === albumId));
    } finally {
        if (albumId) {
            fs.rmSync(path.join(__dirname, '..', 'uploads', albumId), { recursive: true, force: true });
        }
        await new Promise(resolve => adminServer.close(resolve));
    }
});

test('conserva las fotos en gallery_files después de cerrar sesión y reiniciar el servidor', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
    const createAdminServer = () => createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    const listen = server => new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const login = async base => {
        const response = await fetch(`${base}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        assert.equal(response.status, 200);
        const token = (await response.json()).token;
        return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    };

    let albumId = null;
    let firstServer = createAdminServer();
    let secondServer = null;
    await listen(firstServer);
    try {
        let base = `http://127.0.0.1:${firstServer.address().port}`;
        let auth = await login(base);
        const created = await fetch(`${base}/api/gallery/albums`, {
            method: 'POST',
            headers: auth,
            body: JSON.stringify({
                album: { title: 'Álbum persistente', teacher: 'Docente', category: 'fotos' },
                files: [{ name: 'persistente.png', type: 'image/png', base64: png }]
            })
        });
        assert.equal(created.status, 201);
        albumId = (await created.json()).album.id;
        assert.equal(
            database.prepare('SELECT COUNT(*) AS count FROM gallery_files WHERE album_id = ?').get(albumId).count,
            1
        );

        const logout = await fetch(`${base}/api/gallery/logout`, { method: 'POST', headers: auth });
        assert.equal(logout.status, 200);

        const publicAfterLogout = await (await fetch(`${base}/api/gallery/public-albums`)).json();
        assert.ok(publicAfterLogout.albums.some(album => album.id === albumId));
        const fileAfterLogout = await fetch(`${base}/api/gallery/public-albums/${albumId}/files/persistente.png`);
        assert.equal(fileAfterLogout.status, 200);

        await new Promise(resolve => firstServer.close(resolve));
        firstServer = null;

        secondServer = createAdminServer();
        await listen(secondServer);
        base = `http://127.0.0.1:${secondServer.address().port}`;
        const publicAfterRestart = await (await fetch(`${base}/api/gallery/public-albums`)).json();
        assert.ok(publicAfterRestart.albums.some(album => album.id === albumId));
        const fileAfterRestart = await fetch(`${base}/api/gallery/public-albums/${albumId}/files/persistente.png`);
        assert.equal(fileAfterRestart.status, 200);

        auth = await login(base);
        const deleted = await fetch(`${base}/api/gallery/albums/${albumId}`, { method: 'DELETE', headers: auth });
        assert.equal(deleted.status, 200);
    } finally {
        if (albumId) {
            fs.rmSync(path.join(__dirname, '..', 'uploads', albumId), { recursive: true, force: true });
        }
        if (firstServer) await new Promise(resolve => firstServer.close(resolve));
        if (secondServer) await new Promise(resolve => secondServer.close(resolve));
    }
});

test('migra los archivos antiguos guardados como JSON a la tabla gallery_files', () => {
    const legacyPath = path.join(tempDirectory, 'legacy-gallery.sqlite');
    const legacyDatabase = createDatabase(legacyPath);
    legacyDatabase.prepare(`
        INSERT INTO gallery_albums (id, title, teacher, category, files, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(
        'album-legacy',
        'Álbum antiguo',
        'Docente',
        'fotos',
        JSON.stringify([{ name: 'foto.png', type: 'image/png', size: 68, path: 'uploads/album-legacy/foto.png' }]),
        '2026-01-01T00:00:00.000Z'
    );
    legacyDatabase.close();

    const migratedDatabase = createDatabase(legacyPath);
    try {
        const files = migratedDatabase.prepare('SELECT name, type, size, path FROM gallery_files WHERE album_id = ?').all('album-legacy');
        assert.deepEqual(JSON.parse(JSON.stringify(files)), [{
            name: 'foto.png',
            type: 'image/png',
            size: 68,
            path: 'uploads/album-legacy/foto.png'
        }]);
        assert.equal(migratedDatabase.prepare('SELECT files FROM gallery_albums WHERE id = ?').get('album-legacy').files, '[]');
    } finally {
        migratedDatabase.close();
    }
});

test('un administrador puede editar y eliminar noticias', async () => {
    const adminServer = createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        adminServer.once('error', reject);
        adminServer.listen(0, '127.0.0.1', resolve);
    });
    const adminBase = `http://127.0.0.1:${adminServer.address().port}`;
    try {
        const login = await fetch(`${adminBase}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        const token = (await login.json()).token;
        const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

        const created = await fetch(`${adminBase}/api/news`, {
            method: 'POST',
            headers: auth,
            body: JSON.stringify({ title: 'Noticia de prueba', date: '2026-11-29', category: 'Cultural', summary: 'Resumen original' })
        });
        assert.equal(created.status, 201);
        const newsId = (await created.json()).news.id;

        const unsafe = await fetch(`${adminBase}/api/news/${newsId}`, {
            method: 'PATCH',
            headers: auth,
            body: JSON.stringify({ title: '<img src=x onerror=alert(1)>', date: '2026-11-29', category: 'Cultural', summary: 'Resumen' })
        });
        assert.equal(unsafe.status, 400);

        const updated = await fetch(`${adminBase}/api/news/${newsId}`, {
            method: 'PATCH',
            headers: auth,
            body: JSON.stringify({ title: 'Noticia editada', date: '2026-11-29', category: 'Cultural', summary: 'Resumen editado' })
        });
        assert.equal(updated.status, 200);
        assert.equal((await updated.json()).news.title, 'Noticia editada');

        const removed = await fetch(`${adminBase}/api/news/${newsId}`, { method: 'DELETE', headers: auth });
        assert.equal(removed.status, 200);
        const list = await (await fetch(`${adminBase}/api/news`, { headers: auth })).json();
        assert.ok(!list.news.some(item => item.id === newsId));
    } finally {
        await new Promise(resolve => adminServer.close(resolve));
    }
});

test('exige captcha y valida el número de documento', async () => {
    const captcha = await fetch(`${baseUrl}/api/captcha`);
    assert.equal(captcha.status, 200);
    const challenge = await captcha.json();
    assert.match(challenge.image, /^data:image\/svg\+xml;base64,/);

    const withoutCaptcha = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validRequest)
    });
    assert.equal(withoutCaptcha.status, 400);

    const wrongCaptcha = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validRequest, captchaToken: challenge.token, captchaAnswer: 'ZZZZ' })
    });
    assert.equal(wrongCaptcha.status, 400);

    const badCedula = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, documentType: 'Cédula de Ciudadanía', documentNumber: 'abc12345' }))
    });
    assert.equal(badCedula.status, 400);

    const goodCedula = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, documentType: 'Cédula de Ciudadanía', documentNumber: '1010101015' }))
    });
    assert.equal(goodCedula.status, 201);
});

test('valida los datos de quien recibe el documento y muestra el mensaje de éxito', async () => {
    const invalidType = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, studentDocumentType: 'Pasaporte' }))
    });
    assert.equal(invalidType.status, 400);

    const invalidYear = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, schoolYear: '20' }))
    });
    assert.equal(invalidYear.status, 400);

    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.match(script, /Solicitud registrada con éxito/);
    assert.match(script, /Datos de quien recibe los documentos|Nombre completo/);
});

test('no sombrea la variable global document al enviar la solicitud', async () => {
    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.doesNotMatch(script, /const\s+document\s*=/);
    assert.match(script, /const requestedDocument = formData\.get\('document'\)/);
});

test('aplica requisitos especiales al certificado académico y exige confirmar el pago', async () => {
    const accepted = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Certificado Académico',
            studentDocumentType: 'Registro Civil',
            studentGrade: 'Quinto',
            schoolYear: ''
        }))
    });
    assert.equal(accepted.status, 201);

    const acceptedAcceleration = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Certificado Académico',
            studentDocumentType: 'Registro Civil',
            studentGrade: 'Aceleración del Aprendizaje',
            schoolYear: ''
        }))
    });
    assert.equal(acceptedAcceleration.status, 201);

    const missingGrade = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Certificado Académico',
            studentDocumentType: 'Registro Civil',
            studentGrade: '',
            schoolYear: ''
        }))
    });
    assert.equal(missingGrade.status, 400);

    const acceptedCedula = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Certificado Académico',
            studentDocumentType: 'Cédula de Ciudadanía',
            studentGrade: 'Quinto',
            schoolYear: ''
        }))
    });
    assert.equal(acceptedCedula.status, 201);

    const missingPhone = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Certificado Académico',
            studentDocumentType: 'Registro Civil',
            studentGrade: 'Quinto',
            studentPhone: '',
            schoolYear: ''
        }))
    });
    assert.equal(missingPhone.status, 400);

    const invalidStudentType = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Certificado Académico',
            studentDocumentType: 'Pasaporte',
            studentGrade: 'Quinto',
            schoolYear: ''
        }))
    });
    assert.equal(invalidStudentType.status, 400);

    const missingPayment = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, paymentConfirmed: false }))
    });
    assert.equal(missingPayment.status, 400);

    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.match(script, /Certificado Académico/);
    assert.match(script, /Aceleración del Aprendizaje/);
    assert.match(script, /Correo electrónico/);
    assert.match(script, /Teléfono móvil/);
    assert.match(script, /Enviar solicitud/);
    assert.match(script, /Banco Agrario/);
    assert.match(script, /086300028431/);
});

test('envía los datos de la solicitud por FormSubmit cuando está configurado', async () => {
    let captured = null;
    const formServer = createServer({
        database,
        captchaStore,
        config: { formSubmitEmail: 'ieluiscarlosgalan@sedcasanare.gov.co' },
        sendNotification: async () => false,
        sendFormSubmit: async request => {
            captured = request;
            return true;
        },
        rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        formServer.once('error', reject);
        formServer.listen(0, '127.0.0.1', resolve);
    });
    try {
        const response = await fetch(`http://127.0.0.1:${formServer.address().port}/api/document-requests`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(withCaptcha(validRequest))
        });
        assert.equal(response.status, 201);
        assert.equal((await response.json()).emailSent, true);
        assert.ok(captured);
        assert.equal(captured.studentName, 'Juan Pérez López');
        assert.equal(captured.paymentReference, '123456');
        assert.ok(captured.id);
    } finally {
        await new Promise(resolve => formServer.close(resolve));
    }
});

test('registra PQRS y envía sus datos por FormSubmit', async () => {
    let payload = null;
    const pqrsServer = createServer({
        database,
        captchaStore,
        config: { formSubmitEmail: 'ieluiscarlosgalan@sedcasanare.gov.co' },
        sendNotification: async () => false,
        postFormSubmit: async data => {
            payload = data;
            return true;
        },
        rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        pqrsServer.once('error', reject);
        pqrsServer.listen(0, '127.0.0.1', resolve);
    });
    const pqrsBase = `http://127.0.0.1:${pqrsServer.address().port}`;
    const valid = {
        requestType: 'Sugerencia',
        name: 'Ana Pérez',
        email: 'ana@example.com',
        phone: '3507696725',
        relationship: 'Padre/madre de familia',
        description: 'Sugerencia para mejorar el servicio de secretaría.',
        website: ''
    };
    try {
        const ok = await fetch(`${pqrsBase}/api/pqrs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(valid)
        });
        assert.equal(ok.status, 201);
        assert.equal((await ok.json()).emailSent, true);
        assert.ok(payload);
        assert.equal(payload['Tipo de solicitud'], 'Sugerencia');
        assert.equal(payload['Correo electrónico'], 'ana@example.com');

        const invalid = await fetch(`${pqrsBase}/api/pqrs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...valid, requestType: 'Otro' })
        });
        assert.equal(invalid.status, 400);
    } finally {
        await new Promise(resolve => pqrsServer.close(resolve));
    }
});

test('registra el formulario de contacto y lo envía por FormSubmit', async () => {
    let payload = null;
    const contactServer = createServer({
        database,
        captchaStore,
        config: { formSubmitEmail: 'ieluiscarlosgalan@sedcasanare.gov.co' },
        sendNotification: async () => false,
        postFormSubmit: async data => {
            payload = data;
            return true;
        },
        rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        contactServer.once('error', reject);
        contactServer.listen(0, '127.0.0.1', resolve);
    });
    const contactBase = `http://127.0.0.1:${contactServer.address().port}`;
    const valid = {
        name: 'Ana Pérez',
        email: 'ana@example.com',
        subject: 'Consulta sobre matrícula',
        message: 'Quisiera saber los requisitos para la matrícula del próximo año.',
        website: ''
    };
    try {
        const ok = await fetch(`${contactBase}/api/contact`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(valid)
        });
        assert.equal(ok.status, 201);
        assert.equal((await ok.json()).emailSent, true);
        assert.ok(payload);
        assert.equal(payload['Asunto'], 'Consulta sobre matrícula');
        assert.equal(payload['Correo electrónico'], 'ana@example.com');

        const invalid = await fetch(`${contactBase}/api/contact`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...valid, email: 'correo-invalido' })
        });
        assert.equal(invalid.status, 400);
    } finally {
        await new Promise(resolve => contactServer.close(resolve));
    }
});

test('permite administrar el estado de los mensajes de contacto', async () => {
    const messageId = 'contacto-panel-prueba';
    database.prepare(`
        INSERT INTO contact_messages (id, sender_name, sender_email, subject, message, created_at, notification_status, status)
        VALUES (?, ?, ?, ?, ?, ?, 'sent', 'pendiente')
    `).run(messageId, 'Ana Pérez', 'ana@example.com', 'Consulta de prueba', 'Mensaje de prueba para el panel.', new Date().toISOString());

    const adminServer = createServer({
        database,
        captchaStore,
        config: {},
        adminPassword: 'test-admin-pass',
        sendNotification: async () => false,
        rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        adminServer.once('error', reject);
        adminServer.listen(0, '127.0.0.1', resolve);
    });
    const adminBase = `http://127.0.0.1:${adminServer.address().port}`;
    try {
        const login = await fetch(`${adminBase}/api/gallery/auth`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        const token = (await login.json()).token;
        const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

        const updated = await fetch(`${adminBase}/api/contact/${messageId}`, {
            method: 'PATCH',
            headers: auth,
            body: JSON.stringify({ status: 'en proceso' })
        });
        assert.equal(updated.status, 200);
        assert.equal((await updated.json()).status, 'en proceso');
        assert.equal(database.prepare('SELECT status FROM contact_messages WHERE id = ?').get(messageId).status, 'en proceso');

        const invalid = await fetch(`${adminBase}/api/contact/${messageId}`, {
            method: 'PATCH',
            headers: auth,
            body: JSON.stringify({ status: 'inventado' })
        });
        assert.equal(invalid.status, 400);

        const unauthorized = await fetch(`${adminBase}/api/contact/${messageId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'atendido' })
        });
        assert.equal(unauthorized.status, 401);

        const submissions = await (await fetch(`${adminBase}/api/submissions`, { headers: auth })).json();
        const message = submissions.messages.find(item => item.id === messageId);
        assert.ok(message);
        assert.equal(message.status, 'en proceso');
    } finally {
        await new Promise(resolve => adminServer.close(resolve));
        database.prepare('DELETE FROM contact_messages WHERE id = ?').run(messageId);
    }
});

test('exige el período cuando se solicita el boletín de notas', async () => {
    const withoutPeriod = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({ ...validRequest, document: 'Boletín de Notas' }))
    });
    assert.equal(withoutPeriod.status, 400);

    const withPeriod = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Boletín de Notas',
            schoolYear: '',
            bulletinPeriod: 'Tercer período'
        }))
    });
    assert.equal(withPeriod.status, 201);
    const row = database.prepare('SELECT bulletin_period, school_year FROM document_requests WHERE id = ?').get((await withPeriod.json()).id);
    assert.equal(row.bulletin_period, 'Tercer período');
    assert.equal(row.school_year, '');

    const script = await (await fetch(`${baseUrl}/scripts.js`)).text();
    assert.match(script, /Período del boletín/);
    assert.match(script, /Cuarto período/);
    assert.doesNotMatch(script, /request-school-year/);
});

test('rechaza HTML y JavaScript en PQRS y contacto', async () => {
    const pqrsPayloads = [
        { ...validPqrs, name: '<script>alert(1)</script>' },
        { ...validPqrs, description: '<img src=x onerror=alert(1)>' }
    ];
    for (const body of pqrsPayloads) {
        const response = await fetch(`${baseUrl}/api/pqrs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        assert.equal(response.status, 400);
    }
    const contact = await fetch(`${baseUrl}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Ana', email: 'a@b.com', subject: 'javascript:alert(1)', message: 'mensaje de prueba suficiente', website: '' })
    });
    assert.equal(contact.status, 400);
});

test('los correos de FormSubmit incluyen todos los campos de cada formulario', () => {
    const documentPayload = buildFormSubmitPayload({
        id: 'DOC-1',
        document: 'Boletín de Notas',
        price: 6000,
        paymentReference: '123456',
        studentName: 'Ana Pérez',
        studentDocumentType: 'Tarjeta de Identidad',
        studentDocumentNumber: '1234567890',
        studentGrade: 'Quinto',
        studentPhone: '3001234567',
        bulletinPeriod: 'Tercer período',
        email: 'ana@example.com',
        createdAt: '2026-01-01T00:00:00.000Z'
    });
    for (const field of [
        'Radicado', 'Documento solicitado', 'Valor del documento', 'Forma de pago', 'Datos bancarios', 'Comprobante de pago',
        'Pago confirmado por el solicitante',
        'Nombre completo de quien recibe el documento', 'Tipo de documento de quien recibe',
        'Número de documento de quien recibe', 'Curso', 'Correo para enviar el documento',
        'Teléfono móvil', 'Período del boletín', 'Autorización de datos personales',
        'Fecha de recepción', 'Formulario'
    ]) {
        assert.ok(Object.prototype.hasOwnProperty.call(documentPayload, field), `Falta el campo ${field}`);
    }
    assert.equal(documentPayload['Documento solicitado'], 'Boletín de Notas');
    assert.equal(documentPayload['Valor del documento'], '$6.000');
    assert.equal(documentPayload['Forma de pago'], 'Transferencia bancaria');
    assert.equal(documentPayload['Comprobante de pago'], '123456');
    assert.ok(!('Año escolar' in documentPayload));

    const pqrsPayload = buildPqrsFormSubmitPayload({
        id: 'PQRS-1', requestType: 'Queja', name: 'Ana Pérez', email: 'ana@example.com',
        phone: '3001234567', relationship: 'Estudiante', description: 'Descripción completa',
        createdAt: '2026-01-01T00:00:00.000Z'
    });
    for (const field of ['Radicado', 'Tipo de solicitud', 'Nombre completo', 'Correo electrónico', 'Teléfono', 'Relación con la institución', 'Descripción detallada', 'Fecha de recepción', 'Formulario']) {
        assert.ok(Object.prototype.hasOwnProperty.call(pqrsPayload, field), `Falta el campo ${field}`);
    }

    const contactPayload = buildContactFormSubmitPayload({
        id: 'MSG-1', name: 'Ana Pérez', email: 'ana@example.com', subject: 'Matrícula',
        message: 'Mensaje completo', createdAt: '2026-01-01T00:00:00.000Z'
    });
    for (const field of ['Radicado', 'Nombre completo', 'Correo electrónico', 'Asunto', 'Mensaje', 'Fecha de recepción', 'Formulario']) {
        assert.ok(Object.prototype.hasOwnProperty.call(contactPayload, field), `Falta el campo ${field}`);
    }

    const boletinPayload = buildBoletinFormSubmitPayload({
        id: 'BOL-1', studentName: 'Ana Pérez', studentDocumentType: 'Tarjeta de Identidad',
        studentDocumentNumber: '1234567890', grade: 'Quinto', period: 'Tercer período',
        email: 'ana@example.com', createdAt: '2026-01-01T00:00:00.000Z'
    });
    assert.equal(boletinPayload['Nombre del estudiante'], 'Ana Pérez');
    assert.equal(boletinPayload['Período'], 'Tercer período');
    assert.ok(!('Año escolar' in boletinPayload));
});

test('envía los formularios al endpoint AJAX de FormSubmit con JSON', async () => {
    let capturedUrl = null;
    let capturedOptions = null;
    let capturedBody = null;
    const fakeFetch = async (url, options) => {
        capturedUrl = url;
        capturedOptions = options;
        capturedBody = JSON.parse(options.body);
        return { ok: true, status: 200, json: async () => ({ success: 'true', message: 'The form was submitted successfully.' }) };
    };
    const sent = await postToFormSubmit(
        { formSubmitEmail: 'correo@institucion.gov.co', siteUrl: 'https://lucagasa.edu.co' },
        { _subject: 'Prueba', Nombre: 'Ana', Correo: 'ana@example.com' },
        fakeFetch
    );
    assert.equal(sent, true);
    assert.equal(capturedUrl, 'https://formsubmit.co/ajax/correo%40institucion.gov.co');
    assert.match(capturedOptions.headers['Content-Type'], /application\/json/);
    assert.equal(capturedOptions.headers.Origin, 'https://lucagasa.edu.co');
    assert.equal(capturedOptions.headers.Referer, 'https://lucagasa.edu.co/');
    assert.equal(capturedBody.Nombre, 'Ana');
    assert.equal(capturedBody.Correo, 'ana@example.com');
});

test('falla cuando FormSubmit no confirma la entrega', async () => {
    const fakeFetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
    await assert.rejects(
        () => postToFormSubmit({ formSubmitEmail: 'correo@institucion.gov.co' }, { _subject: 'Prueba' }, fakeFetch),
        /no confirmó/
    );
});

test('detecta que FormSubmit requiere activación', async () => {
    const fakeFetch = async () => ({
        ok: true,
        json: async () => ({ success: 'false', message: "This form needs Activation." })
    });
    await assert.rejects(
        () => postToFormSubmit({ formSubmitEmail: 'correo@institucion.gov.co' }, { _subject: 'Prueba' }, fakeFetch),
        /Activation/
    );
});

test('publica noticias con imagen y consulta del radicado PQRS', async () => {
    const publicNews = await fetch(`${baseUrl}/api/public/news`);
    assert.equal(publicNews.status, 200);
    assert.ok(Array.isArray((await publicNews.json()).news));

    const pqrs = await fetch(`${baseUrl}/api/pqrs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validPqrs)
    });
    assert.equal(pqrs.status, 201);
    const radicado = (await pqrs.json()).id;

    const lookup = await (await fetch(`${baseUrl}/api/pqrs/${radicado}`)).json();
    assert.equal(lookup.radicado, radicado);
    assert.equal(lookup.estado, 'atendido');
    const notFound = await fetch(`${baseUrl}/api/pqrs/radicado-inexistente`);
    assert.equal(notFound.status, 404);
});

test('sirve archivos de galería en binario con ETag', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
    const adminServer = createServer({
        database, captchaStore, config: {}, adminPassword: 'test-admin-pass',
        sendNotification: async () => false, rateLimit: { maxRequests: 100, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        adminServer.once('error', reject);
        adminServer.listen(0, '127.0.0.1', resolve);
    });
    const base = `http://127.0.0.1:${adminServer.address().port}`;
    let albumId = null;
    try {
        const login = await fetch(`${base}/api/gallery/auth`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        const token = (await login.json()).token;
        const created = await fetch(`${base}/api/gallery/albums`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ album: { title: 'Binario', teacher: 'Ana', category: 'fotos' }, files: [{ name: 'pixel.png', type: 'image/png', base64: png }] })
        });
        assert.equal(created.status, 201);
        albumId = (await created.json()).album.id;
        const file = await fetch(`${base}/api/gallery/public-albums/${albumId}/files/pixel.png`);
        assert.equal(file.status, 200);
        assert.equal(file.headers.get('content-type'), 'image/png');
        assert.ok(file.headers.get('etag'));
        const buffer = Buffer.from(await file.arrayBuffer());
        assert.ok(buffer.length > 0);
    } finally {
        if (albumId) fs.rmSync(path.join(__dirname, '..', 'uploads', albumId), { recursive: true, force: true });
        await new Promise(resolve => adminServer.close(resolve));
    }
});

test('registra boletines y protege la bandeja de solicitudes', async () => {
    const boletin = await fetch(`${baseUrl}/api/boletin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            studentName: 'Juan Pérez', studentDocumentType: 'Tarjeta de Identidad',
            studentDocumentNumber: '123456789', grade: 'Quinto',
            period: 'Segundo período', email: 'ana@example.com', paymentConfirmed: true, website: ''
        })
    });
    assert.equal(boletin.status, 201);
    const boletinRow = database.prepare('SELECT school_year FROM boletin_requests WHERE id = ?').get((await boletin.json()).id);
    assert.equal(boletinRow.school_year, '');

    const unauthorized = await fetch(`${baseUrl}/api/submissions`);
    assert.equal(unauthorized.status, 401);
});

test('marca la cookie como Secure cuando se configura', async () => {
    const secureServer = createServer({
        database, captchaStore, config: { cookieSecure: true },
        adminPassword: 'test-admin-pass', sendNotification: async () => false,
        rateLimit: { maxRequests: 50, windowMs: 60000 }
    });
    await new Promise((resolve, reject) => {
        secureServer.once('error', reject);
        secureServer.listen(0, '127.0.0.1', resolve);
    });
    try {
        const response = await fetch(`http://127.0.0.1:${secureServer.address().port}/api/gallery/auth`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: 'test-admin-pass' })
        });
        assert.match(response.headers.get('set-cookie') || '', /Secure/);
        assert.match(response.headers.get('set-cookie') || '', /Priority=High/);
    } finally {
        await new Promise(resolve => secureServer.close(resolve));
    }
});

test('crea respaldos de la base de datos con VACUUM INTO', () => {
    const name = backupDatabase(database, databasePath);
    const backupPath = path.join(path.dirname(databasePath), 'backups', name);
    assert.ok(fs.existsSync(backupPath));
    const backup = createDatabase(backupPath);
    const count = backup.prepare('SELECT COUNT(*) AS total FROM document_requests').get().total;
    backup.close();
    assert.ok(count > 0);
});

test('expone las tarifas desde el backend y exige que el precio enviado coincida', async () => {
    const pricesResponse = await fetch(`${baseUrl}/api/document-prices`);
    assert.equal(pricesResponse.status, 200);
    const catalog = await pricesResponse.json();
    assert.equal(catalog.currency, 'COP');
    const prices = Object.fromEntries(catalog.documents.map(doc => [doc.name, doc.price]));
    assert.equal(prices['Certificado Académico'], 6000);
    assert.equal(prices['Boletín de Notas'], 6000);
    assert.equal(prices['Diploma'], 50000);

    const before = database.prepare('SELECT COUNT(*) AS count FROM document_requests').get().count;
    const tampered = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Diploma',
            studentGrade: 'Once',
            price: 1,
            documentPrice: 1,
            total: 1
        }))
    });
    assert.equal(tampered.status, 400);
    assert.match((await tampered.json()).error, /tarifa/i);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM document_requests').get().count, before);

    const accepted = await fetch(`${baseUrl}/api/document-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(withCaptcha({
            ...validRequest,
            document: 'Diploma',
            studentGrade: 'Once'
        }))
    });
    const result = await accepted.json();
    assert.equal(accepted.status, 201);
    assert.equal(result.price, 50000);
    const row = database.prepare('SELECT document_price FROM document_requests WHERE id = ?').get(result.id);
    assert.equal(row.document_price, 50000);
});
