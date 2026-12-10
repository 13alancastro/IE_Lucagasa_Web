'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const nodemailer = require('nodemailer');

const PROJECT_ROOT = __dirname;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_UPLOAD_BODY_BYTES = 40 * 1024 * 1024;
const CONSENT_VERSION = '2026-09-29-v1';
const REQUEST_TYPES = new Set(['Registro Civil', 'Tarjeta de Identidad', 'Cédula de Ciudadanía', 'Cédula de Extranjería']);
const BANK_DETAILS = 'Banco Agrario · Cuenta de Ahorros N° 086300028431';
const STUDENT_DOCUMENT_TYPES = new Set(['Cédula de Ciudadanía', 'Tarjeta de Identidad', 'Registro Civil']);
const PQRS_TYPES = new Set(['Petición', 'Queja', 'Reclamo', 'Sugerencia']);
const BOLETIN_PERIODS = new Set(['Primer período', 'Segundo período', 'Tercer período', 'Cuarto período']);
const STUDENT_GRADES = new Set([
    'Preescolar', 'Primero', 'Segundo', 'Tercero', 'Cuarto', 'Quinto', 'Sexto',
    'Séptimo', 'Octavo', 'Noveno', 'Décimo', 'Once', 'Aceleración del Aprendizaje'
]);
// El diploma solo se entrega en Preescolar, Quinto y Once.
const DIPLOMA_GRADES = new Set(['Preescolar', 'Quinto', 'Once']);
const REQUESTED_DOCUMENTS = new Set([
    'Certificado Académico',
    'Certificado de Estudios',
    'Boletín de Notas',
    'Diploma'
]);
// Tarifas institucionales: única fuente de verdad (no se confía en el navegador).
const DOCUMENT_PRICES = Object.freeze({
    'Certificado Académico': 6000,
    'Certificado de Estudios': 6000,
    'Boletín de Notas': 6000,
    'Diploma': 50000
});
const DOCUMENT_CATALOG = Object.freeze(
    Array.from(REQUESTED_DOCUMENTS, name => ({ name, price: DOCUMENT_PRICES[name] }))
);

function formatPrice(value) {
    return '$' + new Intl.NumberFormat('es-CO').format(Number(value) || 0);
}
const GALLERY_MAX_FILE_BYTES = 25 * 1024 * 1024;
const GALLERY_MAX_FILES_PER_ALBUM = 10;
const GALLERY_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const GALLERY_FILE_TYPES = {
    fotos: { mimePrefix: 'image/', extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'] },
    videos: { mimePrefix: 'video/', extensions: ['mp4', 'mov', 'webm', 'ogg', 'm4v'] },
    documentos: { mimePrefix: '', extensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv'] }
};

function loadEnvFile(filePath = path.join(PROJECT_ROOT, '.env')) {
    if (!fs.existsSync(filePath)) return;

    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
        if (!match || process.env[match[1]] !== undefined) continue;

        let value = match[2].trim();
        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        }
        process.env[match[1]] = value;
    }
}

function readConfig(env = process.env) {
    const port = Number(env.PORT || 3000);
    const smtpPort = Number(env.SMTP_PORT || 587);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('PORT debe ser un número entre 1 y 65535.');
    }
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
        throw new Error('SMTP_PORT debe ser un número entre 1 y 65535.');
    }

    return {
        host: env.HOST || '0.0.0.0',
        port,
        databasePath: path.resolve(PROJECT_ROOT, env.DATABASE_PATH || 'data/document-requests.sqlite'),
        adminEmail: (env.ADMIN_EMAIL || '').trim(),
        adminPassword: (env.ADMIN_PASSWORD || '').trim(),
        smtpHost: (env.SMTP_HOST || '').trim(),
        smtpPort,
        smtpSecure: String(env.SMTP_SECURE || (smtpPort === 465 ? 'true' : 'false')).toLowerCase() === 'true',
        smtpUser: (env.SMTP_USER || '').trim(),
        smtpPassword: env.SMTP_PASS || '',
        mailFrom: (env.MAIL_FROM || env.SMTP_USER || '').trim(),
        corsOrigins: (env.CORS_ORIGIN || '').split(',').map(value => value.trim()).filter(Boolean),
        siteUrl: (env.SITE_URL || 'http://localhost:8080').trim().replace(/\/+$/, ''),
        formSubmitEmail: (env.FORMSUBMIT_EMAIL || '').trim(),
        formSubmitTimeoutMs: Number(env.FORMSUBMIT_TIMEOUT_MS || 90000),
        cookieSecure: String(env.COOKIE_SECURE || (env.NODE_ENV === 'production' ? 'true' : 'false')).toLowerCase() === 'true'
    };
}

function createDatabase(databasePath) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    const database = new DatabaseSync(databasePath);
    database.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS document_requests (
            id TEXT PRIMARY KEY,
            requester_name TEXT NOT NULL,
            requester_document_type TEXT NOT NULL,
            requester_document_number TEXT NOT NULL,
            requested_document TEXT NOT NULL,
            document_price INTEGER NOT NULL DEFAULT 0,
            requester_email TEXT NOT NULL,
            student_name TEXT NOT NULL DEFAULT '',
            student_document_type TEXT NOT NULL DEFAULT '',
            student_document_number TEXT NOT NULL DEFAULT '',
            student_grade TEXT NOT NULL DEFAULT '',
            student_phone TEXT NOT NULL DEFAULT '',
            school_year TEXT NOT NULL DEFAULT '',
            bulletin_period TEXT NOT NULL DEFAULT '',
            consent_version TEXT NOT NULL,
            consented_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            notification_status TEXT NOT NULL DEFAULT 'pending',
            notification_error_code TEXT,
            status TEXT NOT NULL DEFAULT 'pendiente',
            payment_method TEXT NOT NULL DEFAULT '',
            payment_status TEXT NOT NULL DEFAULT 'pendiente',
            payment_reference TEXT NOT NULL DEFAULT '',
            payment_confirmed INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        CREATE INDEX IF NOT EXISTS document_requests_created_at_idx
            ON document_requests(created_at DESC);
        CREATE TABLE IF NOT EXISTS gallery_albums (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            teacher TEXT NOT NULL,
            category TEXT NOT NULL,
            files TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS gallery_files (
            id TEXT PRIMARY KEY,
            album_id TEXT NOT NULL,
            name TEXT NOT NULL,
            type TEXT NOT NULL,
            size INTEGER NOT NULL,
            path TEXT NOT NULL,
            created_at TEXT NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS gallery_files_album_id_idx
            ON gallery_files(album_id);
        CREATE TABLE IF NOT EXISTS pqrs_requests (
            id TEXT PRIMARY KEY,
            request_type TEXT NOT NULL,
            requester_name TEXT NOT NULL,
            requester_email TEXT NOT NULL,
            requester_phone TEXT NOT NULL,
            relationship TEXT NOT NULL,
            description TEXT NOT NULL,
            created_at TEXT NOT NULL,
            notification_status TEXT NOT NULL DEFAULT 'pending',
            status TEXT NOT NULL DEFAULT 'pendiente'
        ) STRICT;
        CREATE TABLE IF NOT EXISTS contact_messages (
            id TEXT PRIMARY KEY,
            sender_name TEXT NOT NULL,
            sender_email TEXT NOT NULL,
            subject TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL,
            notification_status TEXT NOT NULL DEFAULT 'pending',
            status TEXT NOT NULL DEFAULT 'pendiente'
        ) STRICT;
        CREATE TABLE IF NOT EXISTS boletin_requests (
            id TEXT PRIMARY KEY,
            student_name TEXT NOT NULL,
            student_document_type TEXT NOT NULL,
            student_document_number TEXT NOT NULL,
            grade TEXT NOT NULL,
            school_year TEXT NOT NULL,
            period TEXT NOT NULL,
            email TEXT NOT NULL,
            created_at TEXT NOT NULL,
            notification_status TEXT NOT NULL DEFAULT 'pending'
        ) STRICT;
        CREATE TABLE IF NOT EXISTS news (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            date TEXT NOT NULL,
            category TEXT NOT NULL,
            summary TEXT NOT NULL,
            image_url TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        ) STRICT;
    `);

    // Migración: agrega las columnas del estudiante a bases de datos ya existentes.
    const existingColumns = database.prepare('PRAGMA table_info(document_requests)').all().map(row => row.name);
    const studentColumns = {
        student_name: "TEXT NOT NULL DEFAULT ''",
        student_document_type: "TEXT NOT NULL DEFAULT ''",
        student_document_number: "TEXT NOT NULL DEFAULT ''",
        student_grade: "TEXT NOT NULL DEFAULT ''",
        student_phone: "TEXT NOT NULL DEFAULT ''",
        school_year: "TEXT NOT NULL DEFAULT ''",
        bulletin_period: "TEXT NOT NULL DEFAULT ''",
        payment_method: "TEXT NOT NULL DEFAULT ''",
        payment_status: "TEXT NOT NULL DEFAULT 'pendiente'",
        payment_reference: "TEXT NOT NULL DEFAULT ''",
        payment_confirmed: "INTEGER NOT NULL DEFAULT 0",
        document_price: "INTEGER NOT NULL DEFAULT 0"
    };
    for (const [name, definition] of Object.entries(studentColumns)) {
        if (!existingColumns.includes(name)) {
            database.exec(`ALTER TABLE document_requests ADD COLUMN ${name} ${definition}`);
        }
    }
    if (!existingColumns.includes('status')) {
        database.exec("ALTER TABLE document_requests ADD COLUMN status TEXT NOT NULL DEFAULT 'pendiente'");
    }
    const newsColumns = database.prepare('PRAGMA table_info(news)').all().map(row => row.name);
    if (!newsColumns.includes('image_url')) {
        database.exec("ALTER TABLE news ADD COLUMN image_url TEXT NOT NULL DEFAULT ''");
    }
    const pqrsColumns = database.prepare('PRAGMA table_info(pqrs_requests)').all().map(row => row.name);
    if (!pqrsColumns.includes('status')) {
        database.exec("ALTER TABLE pqrs_requests ADD COLUMN status TEXT NOT NULL DEFAULT 'pendiente'");
    }
    const contactColumns = database.prepare('PRAGMA table_info(contact_messages)').all().map(row => row.name);
    if (!contactColumns.includes('status')) {
        database.exec("ALTER TABLE contact_messages ADD COLUMN status TEXT NOT NULL DEFAULT 'pendiente'");
    }

    // Migración: pasa los archivos guardados como JSON a la tabla gallery_files.
    const countFiles = database.prepare('SELECT COUNT(*) AS count FROM gallery_files WHERE album_id = ?');
    const insertLegacyFile = database.prepare(`
        INSERT INTO gallery_files (id, album_id, name, type, size, path, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const album of database.prepare('SELECT id, files, created_at FROM gallery_albums').all()) {
        if (countFiles.get(album.id).count > 0) continue;
        let legacyFiles = [];
        try {
            legacyFiles = JSON.parse(album.files || '[]');
        } catch {
            legacyFiles = [];
        }
        if (!Array.isArray(legacyFiles) || legacyFiles.length === 0) continue;
        for (const file of legacyFiles) {
            if (!file || typeof file.name !== 'string' || typeof file.path !== 'string') continue;
            insertLegacyFile.run(
                crypto.randomUUID(),
                album.id,
                file.name,
                typeof file.type === 'string' && file.type ? file.type : 'application/octet-stream',
                Number.isFinite(file.size) ? file.size : 0,
                file.path,
                album.created_at || new Date().toISOString()
            );
        }
        database.prepare("UPDATE gallery_albums SET files = '[]' WHERE id = ?").run(album.id);
    }
    return database;
}

function mailIsConfigured(config) {
    return Boolean(config.adminEmail && config.smtpHost && config.smtpUser && config.smtpPassword);
}

async function sendEmailNotification(config, request, createTransport = nodemailer.createTransport) {
    if (!mailIsConfigured(config)) return false;

    const transporter = createTransport({
        host: config.smtpHost,
        port: config.smtpPort,
        secure: config.smtpSecure,
        requireTLS: !config.smtpSecure,
        auth: { user: config.smtpUser, pass: config.smtpPassword },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 20000
    });

    const plainText = [
        'Se recibió una solicitud de documento en el sitio institucional.',
        '',
        `Código: ${request.id}`,
        `Documento solicitado: ${request.document}`,
        `Valor del documento: ${formatPrice(request.price)}`,
        `Forma de pago: Transferencia bancaria (${BANK_DETAILS})`,
        `Comprobante de pago: ${request.paymentReference || 'No indicado'}`,
        'Pago confirmado por el solicitante: Sí',
        '',
        'Datos de quien recibe el documento:',
        `Nombre: ${request.studentName || request.name}`,
        `Tipo de documento: ${request.studentDocumentType || request.documentType}`,
        `Número de documento: ${request.studentDocumentNumber || request.documentNumber || 'No indicado'}`,
        `Curso: ${request.studentGrade || 'No aplica'}`,
        `Correo para enviar el documento: ${request.email}`,
        `Teléfono móvil: ${request.studentPhone || 'No indicado'}`,
        `Período del boletín: ${request.bulletinPeriod || 'No aplica'}`,
        '',
        `Fecha de recepción: ${request.createdAt}`,
        '',
        'Puedes responder directamente a este correo para contactar a la persona solicitante.',
        '',
        `La secretaría debe gestionar la emisión del certificado solicitado: ${request.document}.`,
        'El certificado se enviará al correo del solicitante una vez disponible.'
    ].join('\n');

    await transporter.sendMail({
        from: config.mailFrom,
        to: config.adminEmail,
        replyTo: request.email,
        subject: `Solicitud de documento ${request.id}`,
        text: plainText,
        disableFileAccess: true,
        disableUrlAccess: true
    });
    return true;
}

function buildFormSubmitPayload(request) {
    return {
        _subject: `Solicitud de documento: ${request.document} - Radicado ${request.id}`,
        _template: 'table',
        'Radicado': request.id,
        'Documento solicitado': request.document,
        'Valor del documento': formatPrice(request.price),
        'Forma de pago': 'Transferencia bancaria',
        'Datos bancarios': BANK_DETAILS,
        'Comprobante de pago': request.paymentReference || 'No indicado',
        'Pago confirmado por el solicitante': 'Sí',
        'Nombre completo de quien recibe el documento': request.studentName || request.name,
        'Tipo de documento de quien recibe': request.studentDocumentType || request.documentType,
        'Número de documento de quien recibe': request.studentDocumentNumber || request.documentNumber || 'No indicado',
        'Curso': request.studentGrade || 'No aplica',
        'Correo para enviar el documento': request.email,
        'Teléfono móvil': request.studentPhone || 'No indicado',
        'Período del boletín': request.bulletinPeriod || 'No aplica',
        'Autorización de datos personales': 'Aceptada',
        'Fecha de recepción': request.createdAt,
        'Estado': 'Atendido',
        'Formulario': 'Solicitud de documentos en línea'
    };
}

function buildBoletinFormSubmitPayload(request) {
    return {
        _subject: `Solicitud de boletín - Radicado ${request.id}`,
        _template: 'table',
        'Radicado': request.id,
        'Nombre del estudiante': request.studentName,
        'Tipo de documento del estudiante': request.studentDocumentType,
        'Número de documento del estudiante': request.studentDocumentNumber,
        'Grado': request.grade,
        'Período': request.period,
        'Correo para envío': request.email,
        'Fecha de recepción': request.createdAt,
        'Formulario': 'Solicitud de boletín en línea'
    };
}

function buildPqrsFormSubmitPayload(request) {
    return {
        _subject: `PQRS ${request.requestType} - Radicado ${request.id}`,
        _template: 'table',
        'Radicado': request.id,
        'Tipo de solicitud': request.requestType,
        'Nombre completo': request.name,
        'Correo electrónico': request.email,
        'Teléfono': request.phone,
        'Relación con la institución': request.relationship,
        'Descripción detallada': request.description,
        'Fecha de recepción': request.createdAt,
        'Estado': 'Atendido',
        'Formulario': 'PQRS en línea'
    };
}

function buildContactFormSubmitPayload(request) {
    return {
        _subject: `Mensaje de contacto: ${request.subject} - Radicado ${request.id}`,
        _template: 'table',
        'Radicado': request.id,
        'Nombre completo': request.name,
        'Correo electrónico': request.email,
        'Asunto': request.subject,
        'Mensaje': request.message,
        'Fecha de recepción': request.createdAt,
        'Formulario': 'Déjanos un mensaje'
    };
}

let formSubmitActivationPendingUntil = 0;

async function postToFormSubmit(config, payload, fetchImpl = globalThis.fetch) {
    if (!config.formSubmitEmail) return false;
    if (Date.now() < formSubmitActivationPendingUntil) {
        throw new Error('FormSubmit pendiente de activación.');
    }
    // Endpoint AJAX oficial: acepta JSON y confirma la entrega con { success: "true" }.
    const endpoint = `https://formsubmit.co/ajax/${encodeURIComponent(config.formSubmitEmail)}`;
    const siteUrl = (config.siteUrl || 'http://localhost:8080').replace(/\/+$/, '');
    const body = {};
    for (const [key, value] of Object.entries(payload || {})) {
        if (value === undefined || value === null) continue;
        body[key] = String(value);
    }
    const timeoutMs = Number.isFinite(config.formSubmitTimeoutMs) && config.formSubmitTimeoutMs > 0
        ? config.formSubmitTimeoutMs
        : 90000;
    const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Origin: siteUrl,
            Referer: `${siteUrl}/`
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs)
    });
    let result = {};
    try {
        result = await response.json();
    } catch (error) {
        result = {};
    }
    if (!response.ok) {
        throw new Error(result.message || `FormSubmit respondió HTTP ${response.status}`);
    }
    if (result.success === false || result.success === 'false') {
        const message = result.message || 'FormSubmit rechazó el envío.';
        if (/activation/i.test(message)) {
            formSubmitActivationPendingUntil = Date.now() + 60 * 60 * 1000;
        }
        throw new Error(message);
    }
    if (result.success !== true && result.success !== 'true') {
        throw new Error(result.message || 'FormSubmit no confirmó la entrega del correo.');
    }
    formSubmitActivationPendingUntil = 0;
    return true;
}

async function sendViaFormSubmit(config, request, fetchImpl = globalThis.fetch) {
    if (!config.formSubmitEmail) return false;
    return postToFormSubmit(config, buildFormSubmitPayload(request), fetchImpl);
}

function jsonResponse(response, statusCode, body) {
    response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(body));
}

function proxyToApi(request, response, target, requestUrl) {
    return new Promise(resolve => {
        const url = new URL(target);
        const proxyRequest = http.request({
            hostname: url.hostname,
            port: url.port || 80,
            method: request.method,
            path: requestUrl.pathname + requestUrl.search,
            headers: { ...request.headers, host: url.host }
        }, proxied => {
            response.writeHead(proxied.statusCode || 502, proxied.headers);
            proxied.pipe(response);
            proxied.on('end', resolve);
        });
        proxyRequest.on('error', () => {
            jsonResponse(response, 502, { error: 'No se pudo conectar con la API del sitio.' });
            resolve();
        });
        request.pipe(proxyRequest);
    });
}

function httpError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
    const contentType = String(request.headers['content-type'] || '').toLowerCase();
    if (contentType.split(';', 1)[0].trim() !== 'application/json') {
        request.resume();
        return Promise.reject(httpError(415, 'El servidor esperaba datos en formato JSON.'));
    }
    const contentLength = Number(request.headers['content-length'] || 0);
    if (contentLength > maxBytes) {
        request.resume();
        return Promise.reject(httpError(413, 'La solicitud es demasiado grande.'));
    }

    return new Promise((resolve, reject) => {
        const chunks = [];
        let length = 0;
        let finished = false;
        request.on('data', chunk => {
            length += chunk.length;
            if (length > maxBytes) {
                finished = true;
                request.resume();
                reject(httpError(413, 'La solicitud es demasiado grande.'));
                return;
            }
            chunks.push(chunk);
        });
        request.on('end', () => {
            if (finished) return;
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch {
                reject(httpError(400, 'El contenido enviado no es JSON válido.'));
            }
        });
        request.on('error', () => reject(httpError(400, 'No se pudo leer la solicitud.')));
    });
}

// Rechaza etiquetas HTML, esquemas de script y manejadores de eventos en texto del usuario.
const UNSAFE_TEXT_PATTERN = /<[^>]*>|javascript\s*:|data\s*:\s*text\/html|vbscript\s*:|\bon[a-z]+\s*=/i;

function assertSafeText(value, fieldName) {
    if (typeof value === 'string' && UNSAFE_TEXT_PATTERN.test(value)) {
        throw httpError(400, `El campo ${fieldName} contiene texto no permitido.`);
    }
}

function isValidDocumentNumber(value) {
    // Se aceptan cédulas y cédulas de extranjería con 6 a 12 dígitos.
    // No se aplica dígito verificador: existen cédulas válidas de formatos anteriores.
    return /^\d{6,12}$/.test(value);
}

function createCaptchaStore() {
    const challenges = new Map();
    const ttlMs = 5 * 60 * 1000;
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const hash = value => crypto.createHash('sha256').update(value).digest();

    return {
        issue() {
            let answer = '';
            for (let index = 0; index < 4; index += 1) {
                answer += alphabet[crypto.randomInt(alphabet.length)];
            }
            const token = crypto.randomUUID();
            challenges.set(token, { hash: hash(answer), expiresAt: Date.now() + ttlMs });
            for (const [key, entry] of challenges) {
                if (entry.expiresAt < Date.now()) challenges.delete(key);
            }
            return { token, answer };
        },
        verify(token, value) {
            if (typeof token !== 'string' || typeof value !== 'string') return false;
            const entry = challenges.get(token);
            if (!entry) return false;
            challenges.delete(token); // un solo uso
            if (entry.expiresAt < Date.now()) return false;
            const candidate = hash(value.trim().toUpperCase());
            return candidate.length === entry.hash.length && crypto.timingSafeEqual(candidate, entry.hash);
        }
    };
}

function captchaDataUrl(answer) {
    const colors = ['#0d2240', '#1a7c3e', '#b3261e', '#d4a017'];
    let characters = '';
    for (let index = 0; index < answer.length; index += 1) {
        const x = 18 + index * 34;
        const y = 32 + crypto.randomInt(-5, 6);
        const rotation = crypto.randomInt(-16, 17);
        const color = colors[crypto.randomInt(colors.length)];
        characters += `<text x="${x}" y="${y}" fill="${color}" font-family="monospace" font-size="25" font-weight="bold" transform="rotate(${rotation} ${x} ${y})">${answer[index]}</text>`;
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="50" viewBox="0 0 150 50"><rect width="100%" height="100%" fill="#f4f7ee"/><path d="M0 38 L150 12" stroke="#dce9ad" stroke-width="2"/>${characters}</svg>`;
    return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
}

function normalizeAndValidate(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw httpError(400, 'Completa todos los campos requeridos.');
    }

    const readText = value => typeof value === 'string' ? value.trim() : '';
    const studentName = readText(body.studentName).replace(/\s+/g, ' ');
    const studentDocumentType = readText(body.studentDocumentType);
    const studentDocumentNumber = readText(body.studentDocumentNumber);
    const name = (readText(body.name) || studentName).replace(/\s+/g, ' ');
    const documentType = readText(body.documentType) || studentDocumentType;
    const documentNumber = readText(body.documentNumber) || studentDocumentNumber;
    const document = readText(body.document);
    const email = readText(body.email).toLowerCase();
    const studentGrade = readText(body.studentGrade);
    const studentPhone = readText(body.studentPhone);
    const schoolYear = readText(body.schoolYear).slice(0, 60);
    const bulletinPeriod = readText(body.bulletinPeriod);
    const paymentReference = readText(body.paymentReference).slice(0, 80);
    const allText = [name, documentType, documentNumber, document, email, studentName, studentDocumentType, studentDocumentNumber, studentGrade, studentPhone, schoolYear, bulletinPeriod, paymentReference];
    const hasInvalidControls = allText.some(value => /[\u0000-\u001f\u007f]/.test(value));

    for (const [value, field] of [
        [name, 'nombre'], [documentType, 'tipo de documento'], [documentNumber, 'número de documento'],
        [document, 'documento solicitado'], [email, 'correo electrónico'],
        [studentName, 'nombre del estudiante'], [studentDocumentType, 'tipo de documento del estudiante'],
        [studentDocumentNumber, 'documento del estudiante'], [studentGrade, 'curso'], [studentPhone, 'teléfono móvil'],
        [schoolYear, 'año escolar'], [bulletinPeriod, 'período del boletín'], [paymentReference, 'comprobante de pago']
    ]) {
        assertSafeText(value, field);
    }

    if (!name || name.length > 120 || hasInvalidControls) {
        throw httpError(400, 'Revisa el nombre del solicitante.');
    }
    if (!REQUEST_TYPES.has(documentType)) {
        throw httpError(400, 'Selecciona un tipo de documento válido.');
    }
    if (!isValidDocumentNumber(documentNumber)) {
        throw httpError(400, 'El número de documento debe tener entre 6 y 12 dígitos, sin puntos ni espacios.');
    }
    if (!REQUESTED_DOCUMENTS.has(document)) {
        throw httpError(400, 'Selecciona un documento válido.');
    }
    const officialPrice = DOCUMENT_PRICES[document];
    if (!Number.isFinite(Number(body.price)) || Number(body.price) !== officialPrice) {
        throw httpError(400, 'El precio del documento no coincide con la tarifa oficial. Recarga la página e inténtalo de nuevo.');
    }
    if (email.length > 254 || !/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$/i.test(email)) {
        throw httpError(400, 'Escribe un correo electrónico válido.');
    }
    if (!studentName || studentName.length > 120) {
        throw httpError(400, 'Revisa el nombre del estudiante.');
    }
    const isAcademicCertificate = document === 'Certificado Académico';
    if (!STUDENT_DOCUMENT_TYPES.has(studentDocumentType)) {
        throw httpError(400, 'Selecciona el tipo de documento del estudiante.');
    }
    if (!isValidDocumentNumber(studentDocumentNumber)) {
        throw httpError(400, 'El documento del estudiante debe tener entre 6 y 12 dígitos.');
    }
    if (!STUDENT_GRADES.has(studentGrade)) {
        throw httpError(400, isAcademicCertificate
            ? 'Selecciona el curso sobre el cual se solicita el certificado académico.'
            : 'Selecciona un curso válido.');
    }
    if (document === 'Diploma' && !DIPLOMA_GRADES.has(studentGrade)) {
        throw httpError(400, 'El diploma solo se entrega en Preescolar, Quinto u Once.');
    }
    if (!/^\d{10}$/.test(studentPhone)) {
        throw httpError(400, 'Escribe un número de celular de 10 dígitos.');
    }
    if (document === 'Boletín de Notas' && !BOLETIN_PERIODS.has(bulletinPeriod)) {
        throw httpError(400, 'Selecciona el período del boletín que necesitas.');
    }
    if (schoolYear && (!/^\d{4}$/.test(schoolYear) || Number(schoolYear) < 2000 || Number(schoolYear) > 2100)) {
        throw httpError(400, 'Escribe un año escolar válido (4 dígitos).');
    }
    if (body.paymentConfirmed !== true) {
        throw httpError(400, 'Confirma que realizaste el pago antes de enviar la solicitud.');
    }
    if (body.consent !== true) {
        throw httpError(400, 'Debes aceptar el aviso de privacidad para enviar la solicitud.');
    }

    return {
        name, documentType, documentNumber, document, email,
        studentName, studentDocumentType, studentDocumentNumber, studentGrade, studentPhone, schoolYear,
        bulletinPeriod, paymentReference
    };
}

function prepareAlbumFiles(files, category) {
    if (!Array.isArray(files) || files.length < 1 || files.length > GALLERY_MAX_FILES_PER_ALBUM) {
        throw httpError(400, `Se requieren entre 1 y ${GALLERY_MAX_FILES_PER_ALBUM} archivos.`);
    }
    const allowedType = GALLERY_FILE_TYPES[category];
    if (!allowedType) throw httpError(400, 'La categoría del álbum no es válida.');

    const pending = [];
    let totalBytes = 0;
    for (const file of files) {
        if (!file || typeof file !== 'object') throw httpError(400, 'Cada archivo es inválido.');
        const name = typeof file.name === 'string' ? file.name.trim().slice(0, 120) : '';
        const type = typeof file.type === 'string' ? file.type : '';
        const base64 = typeof file.base64 === 'string' ? file.base64 : '';
        if (!name || !type || !base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
            throw httpError(400, 'El archivo está incompleto.');
        }
        assertSafeText(name, 'nombre del archivo');
        assertSafeText(type, 'tipo de archivo');
        const buffer = Buffer.from(base64, 'base64');
        if (buffer.length === 0 || buffer.length > GALLERY_MAX_FILE_BYTES) {
            throw httpError(400, 'El archivo no es válido o supera el tamaño permitido.');
        }
        const extension = name.toLowerCase().split('.').pop() || '';
        const typeAllowed = allowedType.mimePrefix ? type.startsWith(allowedType.mimePrefix) : true;
        if (!typeAllowed && !allowedType.extensions.includes(extension)) {
            throw httpError(400, 'El tipo de archivo no está permitido para la categoría.');
        }
        totalBytes += buffer.length;
        if (totalBytes > GALLERY_MAX_FILE_BYTES) {
            throw httpError(400, 'El tamaño total supera el límite permitido.');
        }
        pending.push({ name, type, size: buffer.length, base64 });
    }
    return pending;
}

function saveAlbumFiles(albumId, pendingFiles) {
    const saveDirectory = path.join(PROJECT_ROOT, 'uploads', albumId);
    fs.mkdirSync(saveDirectory, { recursive: true });
    return pendingFiles.map((file, index) => {
        const safeName = (file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120)) || `archivo-${index + 1}`;
        const filePath = path.join(saveDirectory, `${crypto.randomUUID()}-${safeName}`);
        fs.writeFileSync(filePath, Buffer.from(file.base64, 'base64'));
        return { name: file.name, type: file.type, size: file.size, path: path.relative(PROJECT_ROOT, filePath) };
    });
}

function albumFileFullPath(entry) {
    const uploadsRoot = path.resolve(PROJECT_ROOT, 'uploads');
    const filePath = path.resolve(PROJECT_ROOT, entry.path);
    if (!filePath.startsWith(uploadsRoot + path.sep)) return null;
    return filePath;
}

function galleryFilesForAlbum(database, albumId) {
    return database.prepare(`
        SELECT name, type, size, path
        FROM gallery_files
        WHERE album_id = ?
        ORDER BY created_at ASC, rowid ASC
    `).all(albumId);
}

function insertGalleryFile(database, albumId, file, createdAt = new Date().toISOString()) {
    database.prepare(`
        INSERT INTO gallery_files (id, album_id, name, type, size, path, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), albumId, file.name, file.type || 'application/octet-stream', file.size || 0, file.path, createdAt);
}

function sendGalleryFile(database, albumId, fileName, response, request) {
    const fileEntry = database.prepare(`
        SELECT name, type, size, path
        FROM gallery_files
        WHERE album_id = ? AND name = ?
        ORDER BY rowid ASC
        LIMIT 1
    `).get(albumId, fileName);
    const filePath = fileEntry ? albumFileFullPath(fileEntry) : null;
    if (!filePath) {
        jsonResponse(response, 404, { error: 'Archivo no encontrado.' });
        return;
    }
    try {
        const stat = fs.statSync(filePath);
        const etag = '"' + crypto.createHash('sha256')
            .update(`${fileEntry.path}:${stat.size}:${stat.mtimeMs}`).digest('hex').slice(0, 16) + '"';
        if (request && request.headers['if-none-match'] === etag) {
            response.writeHead(304);
            response.end();
            return;
        }
        response.writeHead(200, {
            'Content-Type': fileEntry.type || 'application/octet-stream',
            'Content-Length': stat.size,
            'Cache-Control': 'private, max-age=3600',
            ETag: etag
        });
        if (request && request.method === 'HEAD') {
            response.end();
            return;
        }
        fs.createReadStream(filePath).pipe(response);
    } catch {
        jsonResponse(response, 404, { error: 'No encontrado.' });
    }
}

function validateNewsBody(body) {
    const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 140) : '';
    const date = typeof body?.date === 'string' ? body.date.trim() : '';
    const category = typeof body?.category === 'string' ? body.category.trim().slice(0, 60) : '';
    const summary = typeof body?.summary === 'string' ? body.summary.trim().slice(0, 600) : '';
    const imageUrl = typeof body?.imageUrl === 'string' ? body.imageUrl.trim().slice(0, 500) : '';
    if (imageUrl && !/^https?:\/\/[^\s<>]+$/i.test(imageUrl)) {
        throw httpError(400, 'La imagen debe ser una URL http:// o https://.');
    }
    assertSafeText(title, 'título de la noticia');
    assertSafeText(category, 'categoría de la noticia');
    assertSafeText(summary, 'resumen de la noticia');
    if (!title || !date || !summary) throw httpError(400, 'Los datos de la noticia están incompletos.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
        throw httpError(400, 'La fecha de la noticia no es válida.');
    }
    return { title, date, category, summary, imageUrl };
}

function backupDatabase(database, databasePath) {
    const backupDir = path.join(path.dirname(databasePath), 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `document-requests-${stamp}.sqlite`;
    const target = path.join(backupDir, fileName).replace(/\\/g, '/').replace(/'/g, "''");
    database.exec(`VACUUM INTO '${target}'`);

    // Copia también los archivos subidos (galería).
    const uploadsSource = path.join(PROJECT_ROOT, 'uploads');
    if (fs.existsSync(uploadsSource)) {
        const uploadsBackup = path.join(backupDir, `uploads-${stamp}`);
        fs.cpSync(uploadsSource, uploadsBackup, { recursive: true });
    }

    const keep = Math.max(1, Number(process.env.BACKUP_KEEP || 7));
    const existing = fs.readdirSync(backupDir)
        .filter(name => /^document-requests-.*\.sqlite$/.test(name))
        .sort();
    while (existing.length > keep) {
        const oldName = existing.shift();
        fs.unlinkSync(path.join(backupDir, oldName));
        const matchingUploads = path.join(backupDir, oldName.replace(/^document-requests-/, 'uploads-').replace(/\.sqlite$/, ''));
        if (fs.existsSync(matchingUploads)) fs.rmSync(matchingUploads, { recursive: true, force: true });
    }
    return fileName;
}

function scheduleDatabaseBackup(database, databasePath) {
    const hours = Number(process.env.BACKUP_INTERVAL_HOURS || 24);
    if (!Number.isFinite(hours) || hours <= 0) return null;
    const run = () => {
        try {
            const name = backupDatabase(database, databasePath);
            console.log(`Respaldo de la base de datos creado: ${name}`);
        } catch (error) {
            console.warn(`No se pudo crear el respaldo: ${error.message}`);
        }
    };
    run();
    const timer = setInterval(run, hours * 60 * 60 * 1000);
    timer.unref();
    return timer;
}

function allowedStaticRelativePath(relativePath) {
    const normalized = relativePath.replace(/\\/g, '/');
    const segments = normalized.split('/');
    if (segments.some(segment => segment === '.' || segment === '..' || segment === '')) return false;
    if (['index.html', 'scripts.js', 'style.css', 'sw.js', 'manifest.webmanifest', 'robots.txt', 'sitemap.xml'].includes(normalized)) return true;
    return normalized.startsWith('img/') || normalized.startsWith('manual convivencia/');
}

function allowedStaticPath(pathname) {
    if (pathname === '/') return true;
    if (!pathname.startsWith('/') || pathname.includes('\\')) return false;
    return allowedStaticRelativePath(pathname.slice(1));
}

const CONTENT_TYPES = new Map([
    ['.css', 'text/css; charset=utf-8'],
    ['.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['.gif', 'image/gif'],
    ['.html', 'text/html; charset=utf-8'],
    ['.jpeg', 'image/jpeg'],
    ['.jpg', 'image/jpeg'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.pdf', 'application/pdf'],
    ['.txt', 'text/plain; charset=utf-8'],
    ['.webmanifest', 'application/manifest+json; charset=utf-8'],
    ['.xml', 'application/xml; charset=utf-8'],
    ['.png', 'image/png'],
    ['.svg', 'image/svg+xml'],
    ['.webp', 'image/webp']
]);

const CONTENT_SECURITY_POLICY = [
    "default-src 'self'",
    "script-src 'self' 'sha256-Rfgz6WwuGsMfjjQp68P3+r/AI7pbDZOWgLvvZMXbnn0=",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https:",
    "connect-src 'self'",
    "worker-src 'self'",
    "frame-src https://www.google.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'"
].join('; ');

function setSecurityHeaders(response) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'same-origin');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
}

async function serveStatic(pathname, response, method = 'GET') {
    if (!allowedStaticPath(pathname)) {
        jsonResponse(response, 404, { error: 'No encontrado.' });
        return;
    }

    const relativePath = pathname === '/' ? 'index.html' : pathname.slice(1);
    const fullPath = path.resolve(PROJECT_ROOT, relativePath);
    const relativeToRoot = path.relative(PROJECT_ROOT, fullPath);
    if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot) || !allowedStaticRelativePath(relativeToRoot)) {
        jsonResponse(response, 404, { error: 'No encontrado.' });
        return;
    }

    try {
        const realPath = await fs.promises.realpath(fullPath);
        const realRelative = path.relative(PROJECT_ROOT, realPath);
        if (realRelative.startsWith('..') || path.isAbsolute(realRelative) || !allowedStaticRelativePath(realRelative)) {
            jsonResponse(response, 404, { error: 'No encontrado.' });
            return;
        }
        const fileStat = await fs.promises.stat(realPath);
        if (!fileStat.isFile()) {
            jsonResponse(response, 404, { error: 'No encontrado.' });
            return;
        }
        const contentType = CONTENT_TYPES.get(path.extname(realPath).toLowerCase());
        if (!contentType) {
            jsonResponse(response, 404, { error: 'No encontrado.' });
            return;
        }
        response.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': fileStat.size,
            'Cache-Control': ['.html', '.js', '.css'].includes(path.extname(realPath).toLowerCase())
                ? 'no-cache'
                : 'public, max-age=3600'
        });
        if (method === 'HEAD') response.end();
        else fs.createReadStream(realPath).pipe(response);
    } catch {
        jsonResponse(response, 404, { error: 'No encontrado.' });
    }
}

function createServer(options = {}) {
    const config = options.config || readConfig();
    const database = options.database || createDatabase(options.databasePath || config.databasePath);
    const ownsDatabase = !options.database;
    const sendNotification = options.sendNotification || (request => sendEmailNotification(config, request));
    const sendFormSubmit = options.sendFormSubmit || (request => sendViaFormSubmit(config, request));
    const postFormSubmit = options.postFormSubmit || (payload => postToFormSubmit(config, payload));
    async function deliverNotification(emailRequest) {
        if (config.formSubmitEmail) {
            try {
                if (await sendFormSubmit(emailRequest)) return true;
            } catch (error) {
                console.warn('FormSubmit no pudo enviar el aviso: %s', error.message);
            }
        }
        return Boolean(await sendNotification(emailRequest));
    }
    const rateLimit = options.rateLimit || { maxRequests: 10, windowMs: 15 * 60 * 1000 };
    const adminPassword = options.adminPassword !== undefined ? options.adminPassword : config.adminPassword;
    const adminSessions = new Map();
    const captchaStore = options.captchaStore || createCaptchaStore();

    const serveApi = options.api !== false;
    const serveStaticFrontend = options.serveStatic !== false;

    function createRateLimiter(limit) {
        const requestCounts = new Map();
        let lastCleanup = Date.now();
        return function isRateLimited(request) {
            const now = Date.now();
            if (now - lastCleanup > limit.windowMs) {
                for (const [ip, entry] of requestCounts) {
                    if (now - entry.startedAt >= limit.windowMs) requestCounts.delete(ip);
                }
                lastCleanup = now;
            }
            const ip = request.socket.remoteAddress || 'unknown';
            let rateEntry = requestCounts.get(ip);
            if (!rateEntry || now - rateEntry.startedAt >= limit.windowMs) {
                rateEntry = { startedAt: now, count: 0 };
                requestCounts.set(ip, rateEntry);
            }
            rateEntry.count += 1;
            return rateEntry.count <= limit.maxRequests;
        };
    }
    const isRateLimited = createRateLimiter(rateLimit);
    const isCaptchaRateLimited = createRateLimiter({ maxRequests: 30, windowMs: 15 * 60 * 1000 });
    const isLoginRateLimited = createRateLimiter({ maxRequests: 3, windowMs: 15 * 60 * 1000 });

    function adminCookieAttributes(maxAge) {
        const attributes = ['HttpOnly', 'SameSite=Strict', 'Path=/api', `Max-Age=${maxAge}`, 'Priority=High'];
        if (config.cookieSecure) attributes.push('Secure');
        return attributes.join('; ');
    }

    function issueAdminToken() {
        const token = crypto.randomUUID();
        adminSessions.set(token, { expiresAt: Date.now() + GALLERY_TOKEN_TTL_MS });
        return token;
    }

    function consumeAdminToken(request) {
        const header = request.headers.authorization || '';
        const parts = header.split(' ');
        const scheme = parts[0];
        const headerToken = parts[1];
        let token = null;
        if (scheme === 'Bearer' && headerToken) {
            token = headerToken;
        } else {
            const cookieHeader = request.headers.cookie || '';
            const cookies = cookieHeader.split(';').map(c => c.trim()).filter(Boolean);
            for (const cookie of cookies) {
                const separator = cookie.indexOf('=');
                if (separator > -1 && cookie.slice(0, separator) === 'admin_token') {
                    token = cookie.slice(separator + 1);
                    break;
                }
            }
        }
        if (!token) return null;
        const session = adminSessions.get(token);
        if (!session) return null;
        if (session.expiresAt < Date.now()) {
            adminSessions.delete(token);
            return null;
        }
        return token;
    }

    function adminPasswordMatches(password) {
        if (!adminPassword) return false;
        const candidate = crypto.createHash('sha256').update(String(password)).digest();
        const expected = crypto.createHash('sha256').update(adminPassword).digest();
        return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
    }

    const server = http.createServer(async (request, response) => {
        setSecurityHeaders(response);

        if (serveApi && config.corsOrigins?.length) {
            const origin = request.headers.origin || '';
            const wildcard = config.corsOrigins.includes('*');
            const allowed = wildcard || config.corsOrigins.includes(origin);
            if (allowed) {
                response.setHeader('Access-Control-Allow-Origin', wildcard ? '*' : origin);
                if (!wildcard) response.setHeader('Access-Control-Allow-Credentials', 'true');
                response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
                response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
                response.setHeader('Vary', 'Origin');
            }
            if (request.method === 'OPTIONS') {
                response.writeHead(allowed ? 204 : 403);
                response.end();
                return;
            }
        }

        const requestUrl = new URL(request.url, 'http://localhost');

        let pathname;
        try {
            pathname = decodeURIComponent(requestUrl.pathname);
        } catch {
            jsonResponse(response, 400, { error: 'La dirección solicitada no es válida.' });
            return;
        }

        if (!serveApi && serveStaticFrontend && pathname.startsWith('/api/') && options.apiProxyTarget) {
            await proxyToApi(request, response, options.apiProxyTarget, requestUrl);
            return;
        }

        if (serveApi && pathname === '/health' && request.method === 'GET') {
            jsonResponse(response, 200, { status: 'ok' });
            return;
        }

        if (serveApi && pathname === '/api/captcha') {
            if (request.method !== 'GET') {
                response.setHeader('Allow', 'GET');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!isCaptchaRateLimited(request)) {
                jsonResponse(response, 429, { error: 'Demasiados intentos. Intenta más tarde.' });
                return;
            }
            const challenge = captchaStore.issue();
            jsonResponse(response, 200, {
                token: challenge.token,
                image: captchaDataUrl(challenge.answer),
                expiresIn: 300
            });
            return;
        }

        if (serveApi && pathname === '/api/document-prices') {
            if (request.method !== 'GET') {
                response.setHeader('Allow', 'GET');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            jsonResponse(response, 200, {
                currency: 'COP',
                bankDetails: BANK_DETAILS,
                documents: DOCUMENT_CATALOG
            });
            return;
        }

        if (serveApi && pathname === '/api/document-requests') {
            if (request.method !== 'POST') {
                response.setHeader('Allow', 'POST');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }

            if (!isRateLimited(request)) {
                jsonResponse(response, 429, { error: 'Se recibieron varias solicitudes seguidas. Intenta más tarde.' });
                return;
            }

            try {
                const body = await readJsonBody(request);
                if (typeof body?.website === 'string' && body.website.trim()) {
                    jsonResponse(response, 201, { id: null, emailSent: false, discarded: true });
                    return;
                }
                if (!captchaStore.verify(body?.captchaToken, body?.captchaAnswer)) {
                    jsonResponse(response, 400, { error: 'La verificación captcha es incorrecta o expiró.' });
                    return;
                }
                const values = normalizeAndValidate(body);
                const id = crypto.randomUUID();
                const consentedAt = new Date().toISOString();
                const price = DOCUMENT_PRICES[values.document] || 0;
                database.prepare(`
                    INSERT INTO document_requests (
                        id, requester_name, requester_document_type, requester_document_number,
                        requested_document, document_price, requester_email, student_name, student_document_type,
                        student_document_number, student_grade, student_phone, school_year, bulletin_period,
                        payment_method, payment_status, payment_reference, payment_confirmed,
                        consent_version, consented_at, created_at, notification_status, status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'atendido')
                `).run(
                    id, values.name, values.documentType, values.documentNumber,
                    values.document, price, values.email, values.studentName, values.studentDocumentType,
                    values.studentDocumentNumber, values.studentGrade, values.studentPhone, values.schoolYear, values.bulletinPeriod,
                    'transferencia', 'pendiente', values.paymentReference, 1,
                    CONSENT_VERSION, consentedAt, consentedAt
                );

                const emailRequest = { id, ...values, price, createdAt: consentedAt };
                let emailSent = false;
                let errorCode = null;
                try {
                    emailSent = Boolean(await deliverNotification(emailRequest));
                } catch (error) {
                    errorCode = typeof error?.code === 'string' ? error.code.slice(0, 40) : 'SMTP_ERROR';
                    console.error('No se pudo enviar el aviso SMTP para la solicitud %s (%s).', id, errorCode);
                }

                database.prepare(`
                    UPDATE document_requests
                    SET notification_status = ?, notification_error_code = ?
                    WHERE id = ?
                `).run(emailSent ? 'sent' : 'failed', errorCode, id);

                jsonResponse(response, 201, { id, emailSent, price });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, {
                    error: error.statusCode ? error.message : 'No se pudo guardar la solicitud. Intenta de nuevo.'
                });
            }
            return;
        }

        if (serveApi && pathname === '/api/boletin') {
            if (request.method !== 'POST') {
                response.setHeader('Allow', 'POST');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!isRateLimited(request)) {
                jsonResponse(response, 429, { error: 'Se recibieron varias solicitudes seguidas. Intenta más tarde.' });
                return;
            }
            try {
                const body = await readJsonBody(request);
                if (typeof body?.website === 'string' && body.website.trim()) {
                    jsonResponse(response, 201, { id: null, emailSent: false, discarded: true });
                    return;
                }
                const fields = {
                    studentName: typeof body?.studentName === 'string' ? body.studentName.trim().replace(/\s+/g, ' ') : '',
                    studentDocumentType: typeof body?.studentDocumentType === 'string' ? body.studentDocumentType.trim() : '',
                    studentDocumentNumber: typeof body?.studentDocumentNumber === 'string' ? body.studentDocumentNumber.trim() : '',
                    grade: typeof body?.grade === 'string' ? body.grade.trim() : '',
                    schoolYear: typeof body?.schoolYear === 'string' ? body.schoolYear.trim() : '',
                    period: typeof body?.period === 'string' ? body.period.trim() : '',
                    email: typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
                };
                for (const [field, value] of Object.entries(fields)) assertSafeText(value, field);
                if (!fields.studentName || fields.studentName.length > 120) throw httpError(400, 'Revisa el nombre del estudiante.');
                if (!STUDENT_DOCUMENT_TYPES.has(fields.studentDocumentType)) throw httpError(400, 'Tipo de documento no válido.');
                if (!isValidDocumentNumber(fields.studentDocumentNumber)) throw httpError(400, 'Documento no válido.');
                if (!STUDENT_GRADES.has(fields.grade)) throw httpError(400, 'Selecciona un grado válido.');
                if (fields.schoolYear && (!/^\d{4}$/.test(fields.schoolYear) || Number(fields.schoolYear) < 2000 || Number(fields.schoolYear) > 2100)) throw httpError(400, 'Año escolar no válido.');
                if (!BOLETIN_PERIODS.has(fields.period) && fields.period !== 'Informe final') throw httpError(400, 'Selecciona un período válido.');
                if (!/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$/i.test(fields.email) || fields.email.length > 254) throw httpError(400, 'Correo no válido.');
                if (body.paymentConfirmed !== true) throw httpError(400, 'Confirma que realizaste el pago.');

                const id = crypto.randomUUID();
                const createdAt = new Date().toISOString();
                database.prepare(`
                    INSERT INTO boletin_requests (
                        id, student_name, student_document_type, student_document_number,
                        grade, school_year, period, email, created_at, notification_status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
                `).run(id, fields.studentName, fields.studentDocumentType, fields.studentDocumentNumber, fields.grade, fields.schoolYear, fields.period, fields.email, createdAt);

                let emailSent = false;
                if (config.formSubmitEmail) {
                    try {
                        emailSent = Boolean(await postFormSubmit(buildBoletinFormSubmitPayload({
                            id, studentName: fields.studentName, studentDocumentType: fields.studentDocumentType,
                            studentDocumentNumber: fields.studentDocumentNumber, grade: fields.grade,
                            period: fields.period, email: fields.email, createdAt
                        })));
                    } catch (error) {
                        console.warn('No se pudo enviar la solicitud de boletín: %s', error.message);
                    }
                }
                database.prepare('UPDATE boletin_requests SET notification_status = ? WHERE id = ?').run(emailSent ? 'sent' : 'failed', id);
                jsonResponse(response, 201, { id, emailSent });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'No se pudo solicitar el boletín.' });
            }
            return;
        }

        if (serveApi && pathname === '/api/pqrs') {
            if (request.method !== 'POST') {
                response.setHeader('Allow', 'POST');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!isRateLimited(request)) {
                jsonResponse(response, 429, { error: 'Se recibieron varias solicitudes seguidas. Intenta más tarde.' });
                return;
            }
            try {
                const body = await readJsonBody(request);
                if (typeof body?.website === 'string' && body.website.trim()) {
                    jsonResponse(response, 201, { id: null, emailSent: false, discarded: true });
                    return;
                }
                const fields = {
                    requestType: typeof body?.requestType === 'string' ? body.requestType.trim() : '',
                    name: typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '',
                    email: typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '',
                    phone: typeof body?.phone === 'string' ? body.phone.trim() : '',
                    relationship: typeof body?.relationship === 'string' ? body.relationship.trim() : '',
                    description: typeof body?.description === 'string' ? body.description.trim().slice(0, 2000) : ''
                };
                for (const [field, value] of Object.entries(fields)) assertSafeText(value, field);
                if (!PQRS_TYPES.has(fields.requestType)) throw httpError(400, 'Selecciona un tipo de solicitud válido.');
                if (!fields.name || fields.name.length > 120) throw httpError(400, 'Revisa tu nombre.');
                if (!/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$/i.test(fields.email) || fields.email.length > 254) {
                    throw httpError(400, 'Escribe un correo electrónico válido.');
                }
                if (!/^[0-9() +.-]{7,20}$/.test(fields.phone)) throw httpError(400, 'Revisa el número de teléfono.');
                if (!fields.relationship || fields.relationship.length > 80) throw httpError(400, 'Selecciona tu relación con la institución.');
                if (!fields.description || fields.description.length < 10) throw httpError(400, 'Describe tu solicitud con más detalle.');

                const id = crypto.randomUUID();
                const createdAt = new Date().toISOString();
                database.prepare(`
                    INSERT INTO pqrs_requests (
                        id, request_type, requester_name, requester_email, requester_phone,
                        relationship, description, created_at, notification_status, status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'atendido')
                `).run(id, fields.requestType, fields.name, fields.email, fields.phone, fields.relationship, fields.description, createdAt);

                let emailSent = false;
                let errorCode = null;
                if (config.formSubmitEmail) {
                    try {
                        emailSent = Boolean(await postFormSubmit(buildPqrsFormSubmitPayload({
                            id, requestType: fields.requestType, name: fields.name, email: fields.email,
                            phone: fields.phone, relationship: fields.relationship, description: fields.description, createdAt
                        })));
                    } catch (error) {
                        errorCode = typeof error?.message === 'string' ? error.message.slice(0, 80) : 'FORMSUBMIT_ERROR';
                        console.warn('No se pudo enviar la PQRS por FormSubmit: %s', errorCode);
                    }
                }
                database.prepare('UPDATE pqrs_requests SET notification_status = ? WHERE id = ?')
                    .run(emailSent ? 'sent' : 'failed', id);
                jsonResponse(response, 201, { id, emailSent });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, {
                    error: error.statusCode ? error.message : 'No se pudo registrar la PQRS. Intenta de nuevo.'
                });
            }
            return;
        }

        const pqrsItemMatch = serveApi && pathname.match(/^\/api\/pqrs\/([^/]+)$/);
        if (pqrsItemMatch) {
            const pqrsId = pqrsItemMatch[1];
            if (request.method === 'GET') {
                const row = database.prepare('SELECT id, request_type, status, created_at FROM pqrs_requests WHERE id = ?').get(pqrsId);
                if (!row) {
                    jsonResponse(response, 404, { error: 'No se encontró el radicado.' });
                    return;
                }
                jsonResponse(response, 200, {
                    radicado: row.id,
                    tipo: row.request_type,
                    estado: row.status,
                    fecha: row.created_at
                });
                return;
            }
            if (request.method === 'PATCH') {
                if (!consumeAdminToken(request)) {
                    jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                    return;
                }
                try {
                    const body = await readJsonBody(request);
                    const allowedStatuses = new Set(['pendiente', 'en proceso', 'atendido']);
                    const status = typeof body?.status === 'string' ? body.status.trim() : '';
                    if (!allowedStatuses.has(status)) throw httpError(400, 'Estado no válido.');
                    const result = database.prepare('UPDATE pqrs_requests SET status = ? WHERE id = ?').run(status, pqrsId);
                    if (result.changes === 0) {
                        jsonResponse(response, 404, { error: 'No se encontró el radicado.' });
                        return;
                    }
                    jsonResponse(response, 200, { radicado: pqrsId, estado: status });
                } catch (error) {
                    jsonResponse(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'No se pudo actualizar.' });
                }
                return;
            }
            response.setHeader('Allow', 'GET, PATCH');
            jsonResponse(response, 405, { error: 'Método no permitido.' });
            return;
        }

        if (serveApi && pathname === '/api/contact') {
            if (request.method !== 'POST') {
                response.setHeader('Allow', 'POST');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!isRateLimited(request)) {
                jsonResponse(response, 429, { error: 'Se recibieron varias solicitudes seguidas. Intenta más tarde.' });
                return;
            }
            try {
                const body = await readJsonBody(request);
                if (typeof body?.website === 'string' && body.website.trim()) {
                    jsonResponse(response, 201, { id: null, emailSent: false, discarded: true });
                    return;
                }
                const fields = {
                    name: typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '',
                    email: typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '',
                    subject: typeof body?.subject === 'string' ? body.subject.trim().slice(0, 140) : '',
                    message: typeof body?.message === 'string' ? body.message.trim().slice(0, 2000) : ''
                };
                for (const [field, value] of Object.entries(fields)) assertSafeText(value, field);
                if (!fields.name || fields.name.length > 120) throw httpError(400, 'Revisa tu nombre.');
                if (!/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+[A-Z]{2,63}$/i.test(fields.email) || fields.email.length > 254) {
                    throw httpError(400, 'Escribe un correo electrónico válido.');
                }
                if (!fields.subject) throw httpError(400, 'Escribe el asunto del mensaje.');
                if (!fields.message || fields.message.length < 10) throw httpError(400, 'Escribe tu mensaje con más detalle.');

                const id = crypto.randomUUID();
                const createdAt = new Date().toISOString();
                database.prepare(`
                    INSERT INTO contact_messages (
                        id, sender_name, sender_email, subject, message, created_at, notification_status
                    ) VALUES (?, ?, ?, ?, ?, ?, 'pending')
                `).run(id, fields.name, fields.email, fields.subject, fields.message, createdAt);

                let emailSent = false;
                if (config.formSubmitEmail) {
                    try {
                        emailSent = Boolean(await postFormSubmit(buildContactFormSubmitPayload({
                            id, name: fields.name, email: fields.email, subject: fields.subject, message: fields.message, createdAt
                        })));
                    } catch (error) {
                        console.warn('No se pudo enviar el mensaje de contacto por FormSubmit: %s', error.message);
                    }
                }
                database.prepare('UPDATE contact_messages SET notification_status = ? WHERE id = ?')
                    .run(emailSent ? 'sent' : 'failed', id);
                jsonResponse(response, 201, { id, emailSent });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, {
                    error: error.statusCode ? error.message : 'No se pudo enviar el mensaje. Intenta de nuevo.'
                });
            }
            return;
        }

        const contactItemMatch = serveApi && pathname.match(/^\/api\/contact\/([^/]+)$/);
        if (contactItemMatch) {
            if (request.method !== 'PATCH') {
                response.setHeader('Allow', 'PATCH');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!consumeAdminToken(request)) {
                jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                return;
            }
            try {
                const contactId = contactItemMatch[1];
                const body = await readJsonBody(request);
                const allowedStatuses = new Set(['pendiente', 'en proceso', 'atendido']);
                const status = typeof body?.status === 'string' ? body.status.trim() : '';
                if (!allowedStatuses.has(status)) throw httpError(400, 'Estado no válido.');
                const result = database.prepare('UPDATE contact_messages SET status = ? WHERE id = ?').run(status, contactId);
                if (result.changes === 0) {
                    jsonResponse(response, 404, { error: 'No se encontró el mensaje.' });
                    return;
                }
                jsonResponse(response, 200, { id: contactId, status });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'No se pudo actualizar el mensaje.' });
            }
            return;
        }

        if (serveApi && pathname === '/api/gallery/public-albums') {
            if (request.method !== 'GET') {
                response.setHeader('Allow', 'GET');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            const category = requestUrl.searchParams.get('category');
            const rows = database.prepare('SELECT * FROM gallery_albums ORDER BY created_at DESC').all();
            const albums = rows
                .filter(row => !category || row.category === category)
                .map(row => ({
                    id: row.id,
                    title: row.title,
                    teacher: row.teacher,
                    category: row.category,
                    createdAt: row.created_at,
                    files: galleryFilesForAlbum(database, row.id)
                }));
            jsonResponse(response, 200, { albums });
            return;
        }

        const publicFileMatch = serveApi && pathname.match(/^\/api\/gallery\/public-albums\/([^/]+)\/files\/([^/]+)$/);
        if (publicFileMatch) {
            if (!['GET', 'HEAD'].includes(request.method)) {
                response.setHeader('Allow', 'GET, HEAD');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            sendGalleryFile(database, publicFileMatch[1], publicFileMatch[2], response, request);
            return;
        }

        if (serveApi && pathname === '/api/gallery/auth') {
            if (request.method !== 'POST') {
                response.setHeader('Allow', 'POST');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!isLoginRateLimited(request)) {
                jsonResponse(response, 429, { error: 'Se recibieron varias solicitudes seguidas. Intenta más tarde.' });
                return;
            }
            try {
                const body = await readJsonBody(request);
                if (!adminPasswordMatches(body?.password)) {
                    jsonResponse(response, 401, { error: 'La contraseña de administrador es incorrecta.' });
                    return;
                }
                const token = issueAdminToken();
                response.setHeader('Set-Cookie', `admin_token=${token}; ${adminCookieAttributes(Math.floor(GALLERY_TOKEN_TTL_MS / 1000))};`);
                jsonResponse(response, 200, { token, expiresIn: GALLERY_TOKEN_TTL_MS / 1000 });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, {
                    error: error.statusCode ? error.message : 'No se pudo procesar la autenticación.'
                });
            }
            return;
        }

        if (serveApi && pathname === '/api/gallery/albums') {
            if (request.method === 'GET') {
                const authToken = consumeAdminToken(request);
                if (!authToken) {
                    jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                    return;
                }
                const category = requestUrl.searchParams.get('category');
                const rows = database.prepare('SELECT * FROM gallery_albums ORDER BY created_at DESC').all();
                const albums = rows
                    .filter(row => !category || row.category === category)
                    .map(row => ({
                        id: row.id,
                        title: row.title,
                        teacher: row.teacher,
                        category: row.category,
                        createdAt: row.created_at,
                        files: galleryFilesForAlbum(database, row.id)
                    }));
                jsonResponse(response, 200, { albums });
                return;
            }
            if (request.method === 'POST') {
                const authToken = consumeAdminToken(request);
                if (!authToken) {
                    jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                    return;
                }
                try {
                    const body = await readJsonBody(request, MAX_UPLOAD_BODY_BYTES);
                    const album = body?.album;
                    if (!album || typeof album !== 'object' || Array.isArray(album)) {
                        throw httpError(400, 'Los datos del álbum están incompletos.');
                    }
                    const title = typeof album.title === 'string' ? album.title.trim().slice(0, 100) : '';
                    const teacher = typeof album.teacher === 'string' ? album.teacher.trim().slice(0, 80) : '';
                    const category = typeof album.category === 'string' ? album.category : '';
                    assertSafeText(title, 'nombre del álbum');
    assertSafeText(teacher, 'nombre del docente');
    if (!title || !teacher || !Object.prototype.hasOwnProperty.call(GALLERY_FILE_TYPES, category)) {
                        throw httpError(400, 'Los datos del álbum están incompletos.');
                    }
                    const pendingFiles = prepareAlbumFiles(body.files, category);
                    const albumId = crypto.randomUUID();
                    const createdAt = new Date().toISOString();
                    const storedFiles = saveAlbumFiles(albumId, pendingFiles);
                    try {
                        database.prepare(`
                            INSERT INTO gallery_albums (id, title, teacher, category, files, created_at)
                            VALUES (?, ?, ?, ?, ?, ?)
                        `).run(albumId, title, teacher, category, '[]', createdAt);
                        for (const file of storedFiles) insertGalleryFile(database, albumId, file, createdAt);
                    } catch (error) {
                        try { database.prepare('DELETE FROM gallery_files WHERE album_id = ?').run(albumId); } catch { /* sin datos que borrar */ }
                        try { database.prepare('DELETE FROM gallery_albums WHERE id = ?').run(albumId); } catch { /* sin datos que borrar */ }
                        fs.rmSync(path.join(PROJECT_ROOT, 'uploads', albumId), { recursive: true, force: true });
                        throw error;
                    }

                    jsonResponse(response, 201, {
                        album: { id: albumId, title, teacher, category, createdAt, files: storedFiles },
                        files: storedFiles
                    });
                    return;
                } catch (error) {
                    jsonResponse(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'No se pudo guardar el álbum.' });
                }
                return;
            }
            response.setHeader('Allow', 'GET, POST');
            jsonResponse(response, 405, { error: 'Método no permitido.' });
            return;
        }

        const galleryAlbumMatch = serveApi && pathname.match(/^\/api\/gallery\/albums\/([^/]+)$/);
        if (galleryAlbumMatch) {
            if (!['PATCH', 'DELETE'].includes(request.method)) {
                response.setHeader('Allow', 'PATCH, DELETE');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!consumeAdminToken(request)) {
                jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                return;
            }
            try {
                const albumId = galleryAlbumMatch[1];
                const album = database.prepare('SELECT * FROM gallery_albums WHERE id = ?').get(albumId);
                if (!album) {
                    jsonResponse(response, 404, { error: 'Álbum no encontrado.' });
                    return;
                }
                if (request.method === 'DELETE') {
                    for (const entry of galleryFilesForAlbum(database, albumId)) {
                        const filePath = albumFileFullPath(entry);
                        if (filePath) {
                            try { fs.unlinkSync(filePath); } catch (error) { /* el archivo ya no existe */ }
                        }
                    }
                    fs.rmSync(path.join(PROJECT_ROOT, 'uploads', albumId), { recursive: true, force: true });
                    database.prepare('DELETE FROM gallery_files WHERE album_id = ?').run(albumId);
                    database.prepare('DELETE FROM gallery_albums WHERE id = ?').run(albumId);
                    jsonResponse(response, 200, { ok: true });
                    return;
                }
                const body = await readJsonBody(request);
                const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 100) : '';
                assertSafeText(title, 'nombre del álbum');
                if (!title) throw httpError(400, 'El nombre del álbum no puede estar vacío.');
                database.prepare('UPDATE gallery_albums SET title = ? WHERE id = ?').run(title, albumId);
                jsonResponse(response, 200, {
                    album: { ...album, title, files: galleryFilesForAlbum(database, albumId) }
                });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'No se pudo actualizar el álbum.' });
            }
            return;
        }

        const galleryFilesMatch = serveApi && pathname.match(/^\/api\/gallery\/albums\/([^/]+)\/files$/);
        if (galleryFilesMatch) {
            if (request.method !== 'POST') {
                response.setHeader('Allow', 'POST');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!consumeAdminToken(request)) {
                jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                return;
            }
            try {
                const albumId = galleryFilesMatch[1];
                const album = database.prepare('SELECT * FROM gallery_albums WHERE id = ?').get(albumId);
                if (!album) {
                    jsonResponse(response, 404, { error: 'Álbum no encontrado.' });
                    return;
                }
                const body = await readJsonBody(request, MAX_UPLOAD_BODY_BYTES);
                const incoming = Array.isArray(body?.files) ? body.files : [];
                const existing = galleryFilesForAlbum(database, albumId);
                if (existing.length + incoming.length > GALLERY_MAX_FILES_PER_ALBUM) {
                    throw httpError(400, `El álbum no puede superar los ${GALLERY_MAX_FILES_PER_ALBUM} archivos.`);
                }
                const pending = prepareAlbumFiles(incoming, album.category);
                const stored = saveAlbumFiles(albumId, pending);
                try {
                    for (const file of stored) insertGalleryFile(database, albumId, file);
                } catch (error) {
                    for (const file of stored) {
                        const filePath = albumFileFullPath(file);
                        if (filePath) {
                            try { fs.unlinkSync(filePath); } catch { /* el archivo ya no existe */ }
                        }
                    }
                    throw error;
                }
                const files = existing.concat(stored);
                jsonResponse(response, 200, { files });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'No se pudieron agregar los archivos.' });
            }
            return;
        }

        const galleryFileMatch = serveApi && pathname.match(/^\/api\/gallery\/albums\/([^/]+)\/files\/([^/]+)$/);
        if (galleryFileMatch) {
            if (!['GET', 'HEAD', 'DELETE'].includes(request.method)) {
                response.setHeader('Allow', 'GET, HEAD, DELETE');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            const authToken = consumeAdminToken(request);
            if (!authToken) {
                jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                return;
            }
            const albumId = galleryFileMatch[1];
            const fileName = galleryFileMatch[2];
            const fileEntry = database.prepare(`
                SELECT rowid AS row_id, name, type, size, path
                FROM gallery_files
                WHERE album_id = ? AND name = ?
                ORDER BY rowid ASC
                LIMIT 1
            `).get(albumId, fileName);
            const filePath = fileEntry ? albumFileFullPath(fileEntry) : null;
            if (!fileEntry || !filePath) {
                jsonResponse(response, 404, { error: 'Archivo no encontrado.' });
                return;
            }
            if (request.method === 'DELETE') {
                try {
                    fs.unlinkSync(filePath);
                } catch (error) {
                    if (error.code !== 'ENOENT') {
                        jsonResponse(response, 500, { error: 'No se pudo eliminar el archivo.' });
                        return;
                    }
                }
                database.prepare('DELETE FROM gallery_files WHERE rowid = ?').run(fileEntry.row_id);
                const remaining = galleryFilesForAlbum(database, albumId);
                const directory = path.dirname(filePath);
                try {
                    if (fs.readdirSync(directory).length === 0) fs.rmdirSync(directory);
                } catch (error) { /* se ignora si la carpeta aún tiene archivos */ }
                jsonResponse(response, 200, { files: remaining });
                return;
            }
            try {
                sendGalleryFile(database, albumId, fileName, response, request);
            } catch {
                jsonResponse(response, 404, { error: 'No encontrado.' });
            }
            return;
        }

        if (serveApi && pathname === '/api/gallery/logout') {
            if (request.method !== 'POST') {
                response.setHeader('Allow', 'POST');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            const logoutToken = consumeAdminToken(request);
            if (logoutToken) adminSessions.delete(logoutToken);
            response.setHeader('Set-Cookie', `admin_token=; ${adminCookieAttributes(0)};`);
            jsonResponse(response, 200, { ok: true });
            return;
        }

        const newsItemMatch = serveApi && pathname.match(/^\/api\/news\/([^/]+)$/);
        if (newsItemMatch) {
            if (!['PATCH', 'DELETE'].includes(request.method)) {
                response.setHeader('Allow', 'PATCH, DELETE');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!consumeAdminToken(request)) {
                jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                return;
            }
            const newsId = newsItemMatch[1];
            const existing = database.prepare('SELECT * FROM news WHERE id = ?').get(newsId);
            if (!existing) {
                jsonResponse(response, 404, { error: 'Noticia no encontrada.' });
                return;
            }
            if (request.method === 'DELETE') {
                database.prepare('DELETE FROM news WHERE id = ?').run(newsId);
                jsonResponse(response, 200, { ok: true });
                return;
            }
            try {
                const values = validateNewsBody(await readJsonBody(request));
                database.prepare(`
                    UPDATE news SET title = ?, date = ?, category = ?, summary = ?, image_url = ? WHERE id = ?
                `).run(values.title, values.date, values.category, values.summary, values.imageUrl, newsId);
                jsonResponse(response, 200, { news: { ...existing, ...values } });
            } catch (error) {
                jsonResponse(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'No se pudo actualizar la noticia.' });
            }
            return;
        }

        if (serveApi && pathname === '/api/submissions') {
            if (request.method === 'DELETE') {
                if (!consumeAdminToken(request)) {
                    jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                    return;
                }
                database.prepare('DELETE FROM document_requests').run();
                database.prepare('DELETE FROM pqrs_requests').run();
                database.prepare('DELETE FROM contact_messages').run();
                database.prepare('DELETE FROM boletin_requests').run();
                jsonResponse(response, 200, { ok: true });
                return;
            }
            if (request.method !== 'GET') {
                response.setHeader('Allow', 'GET, DELETE');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            if (!consumeAdminToken(request)) {
                jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                return;
            }
            jsonResponse(response, 200, {
                requests: database.prepare('SELECT * FROM document_requests ORDER BY created_at DESC LIMIT 200').all(),
                pqrs: database.prepare('SELECT * FROM pqrs_requests ORDER BY created_at DESC LIMIT 200').all(),
                messages: database.prepare('SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 200').all(),
                boletines: database.prepare('SELECT * FROM boletin_requests ORDER BY created_at DESC LIMIT 200').all()
            });
            return;
        }

        if (serveApi && pathname === '/api/public/news') {
            if (request.method !== 'GET') {
                response.setHeader('Allow', 'GET');
                jsonResponse(response, 405, { error: 'Método no permitido.' });
                return;
            }
            const rows = database.prepare('SELECT * FROM news ORDER BY date DESC, created_at DESC').all();
            jsonResponse(response, 200, { news: rows });
            return;
        }

        if (serveApi && pathname === '/api/news') {
            if (request.method === 'POST') {
                const authToken = consumeAdminToken(request);
                if (!authToken) {
                    jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                    return;
                }
                try {
                    const body = await readJsonBody(request);
                    const { title, date, category, summary, imageUrl } = validateNewsBody(body);
                    const createdAt = new Date().toISOString();
                    const newsId = crypto.randomUUID();
                    database.prepare(`
                        INSERT INTO news (id, title, date, category, summary, image_url, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                    `).run(newsId, title, date, category, summary, imageUrl, createdAt);
                    jsonResponse(response, 201, { news: { id: newsId, title, date, category, summary, imageUrl, createdAt } });
                    return;
                } catch (error) {
                    jsonResponse(response, error.statusCode || 500, { error: error.statusCode ? error.message : 'No se pudo publicar la noticia.' });
                }
                return;
            }
            if (request.method === 'GET') {
                const authToken = consumeAdminToken(request);
                if (!authToken) {
                    jsonResponse(response, 401, { error: 'Se requiere autenticación de administrador.' });
                    return;
                }
                const rows = database.prepare('SELECT * FROM news ORDER BY created_at DESC').all();
                jsonResponse(response, 200, { news: rows });
                return;
            }
            response.setHeader('Allow', 'GET, POST');
            jsonResponse(response, 405, { error: 'Método no permitido.' });
            return;
        }

        if (serveApi && pathname.startsWith('/api/')) {
            jsonResponse(response, 404, { error: 'No encontrado.' });
            return;
        }
        if (!['GET', 'HEAD'].includes(request.method)) {
            response.setHeader('Allow', 'GET, HEAD');
            jsonResponse(response, 405, { error: 'Método no permitido.' });
            return;
        }
        if (serveStaticFrontend) {
            await serveStatic(pathname, response, request.method);
        } else {
            jsonResponse(response, 404, { error: 'No encontrado.' });
        }
    });

    if (ownsDatabase) server.once('close', () => database.close());
    return server;
}

if (require.main === module) {
    try {
        loadEnvFile();
        const config = readConfig();
        const database = createDatabase(config.databasePath);
        scheduleDatabaseBackup(database, config.databasePath);

        const apiServer = createServer({ config, database, serveStatic: false });
        apiServer.listen(config.port, config.host, () => {
            console.log(`API del sitio disponible en http://localhost:${config.port}`);
            console.log(`Base de datos: ${config.databasePath}`);
            if (!mailIsConfigured(config)) {
                console.warn('Avisos por correo desactivados: completa ADMIN_EMAIL y SMTP_* en .env.');
            }
        });

        const frontendPort = Number(process.env.FRONTEND_PORT || 8080);
        const frontendServer = createServer({
            config: { ...config, port: frontendPort },
            database,
            serveStatic: true,
            api: false,
            apiProxyTarget: `http://127.0.0.1:${config.port}`
        });
        frontendServer.listen(frontendPort, config.host, () => {
            console.log(`Sitio web disponible en http://localhost:${frontendPort}`);
        });

        let closing = false;
        function shutdown(signal) {
            if (closing) return;
            closing = true;
            console.log(`\nCerrando servidores (${signal})...`);
            let pending = 2;
            const done = () => {
                pending -= 1;
                if (pending !== 0) return;
                try { database.close(); } catch (error) { /* ya cerrada */ }
                process.exit(0);
            };
            apiServer.close(done);
            frontendServer.close(done);
            setTimeout(() => process.exit(0), 5000).unref();
        }
        process.on('SIGTERM', () => shutdown('SIGTERM'));
        process.on('SIGINT', () => shutdown('SIGINT'));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

module.exports = {
    CONSENT_VERSION,
    assertSafeText,
    backupDatabase,
    buildContactFormSubmitPayload,
    buildBoletinFormSubmitPayload,
    buildFormSubmitPayload,
    buildPqrsFormSubmitPayload,
    createCaptchaStore,
    postToFormSubmit,
    createDatabase,
    createServer,
    mailIsConfigured,
    normalizeAndValidate,
    readConfig,
    sendEmailNotification
};
