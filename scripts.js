// ======================================================
// TABS / PESTAÑAS
// ======================================================

function showTab(id) {
    const targetPanel = document.getElementById('panel-' + id);
    if (!targetPanel) return;

    document.querySelectorAll('.panel').forEach(panel => {
        const isActive = panel === targetPanel;
        panel.classList.toggle('active', isActive);
        panel.setAttribute('aria-hidden', String(!isActive));
    });

    document.querySelectorAll('.tab-btn').forEach(button => {
        const isActive = button.dataset.tab === id;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-selected', String(isActive));
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });

}

document.getElementById('nav-inner')?.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;

    const tabs = Array.from(document.querySelectorAll('.tab-btn'));
    const currentIndex = tabs.indexOf(document.activeElement);
    if (currentIndex < 0 || tabs.length === 0) return;

    event.preventDefault();
    let nextIndex = currentIndex;
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = tabs.length - 1;

    tabs[nextIndex].focus();
    tabs[nextIndex].scrollIntoView({ block: 'nearest', inline: 'nearest' });
    tabs[nextIndex].click();
});

// ======================================================
// DESPLAZAMIENTO DEL MENÚ (NAV SCROLL)
// ======================================================

function scrollNav(direction) {
    const navInner = document.getElementById('nav-inner');
    if (navInner) {
        const scrollAmount = 200;
        navInner.scrollBy({
            left: direction * scrollAmount,
            behavior: 'smooth'
        });
    }
}

// ======================================================
// MODAL DE SOLICITUD DE DOCUMENTOS
// ======================================================

let modalReturnFocus = null;

function validateRequestStep(step) {
    const form = document.getElementById('document-request-form');
    if (!form) return false;
    let valid = true;
    const section = form.querySelector(`.form-step[data-step="${step}"]`);
    if (!section) return false;

    section.querySelectorAll('[required]').forEach(field => {
        if (field.closest('[hidden]')) return;
        const error = field.parentElement?.querySelector('.field-error');
        let message = '';
        if (field.type === 'checkbox') {
            if (!field.checked) {
                message = field.id === 'request-payment-confirmed'
                    ? 'Confirma que realizaste el pago.'
                    : 'Debes autorizar el tratamiento de tus datos.';
            }
        } else if (!field.value.trim()) {
            if (field.id === 'request-student-grade') {
                message = 'Selecciona el curso.';
            } else {
                message = 'Este campo es obligatorio.';
            }
        } else if (field.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(field.value)) {
            message = 'Escribe un correo electrónico válido.';
        } else if (field.id === 'request-document-number' || field.id === 'request-student-doc-number') {
            if (!documentNumberEsValido(field.value)) {
                message = 'Escribe entre 6 y 12 dígitos, sin puntos ni espacios.';
            }
        } else if (field.id === 'request-student-phone') {
            if (!/^\d{10}$/.test(field.value)) {
                message = 'Escribe un número de celular de 10 dígitos.';
            }
        }
        if (error) error.textContent = message;
        if (message) valid = false;
    });
    if (!valid) section.querySelector('.field-error:not(:empty)')?.scrollIntoView({ block: 'center' });
    return valid;
}

function showRequestStep(form, step) {
    form.querySelectorAll('.form-step').forEach(section => {
        section.hidden = Number(section.dataset.step) !== step;
    });
    form.querySelectorAll('.form-progress-step').forEach((bar, index) => {
        bar.classList.toggle('current', index === step - 1);
        bar.classList.toggle('done', index < step - 1);
    });
    form.querySelector(`.form-step[data-step="${step}"] input:not([tabindex="-1"])`)?.focus();
}

function openModal(options = {}) {
    const overlay = document.getElementById('modal-overlay');
    const body = document.getElementById('modal-body');
    if (!overlay || !body) return;

    modalReturnFocus = document.activeElement;
    body.innerHTML = `<form class="form-wrap" id="document-request-form" novalidate>
    <div class="form-progress" aria-hidden="true">
      <span class="form-progress-step current"></span>
      <span class="form-progress-step"></span>
      <span class="form-progress-step"></span>
    </div>

    <section class="form-step" data-step="1">
      <p class="form-step-hint">Paso 1 de 3 · Documento solicitado</p>
      <div class="fr">
        <label for="request-document">Documento requerido</label>
        <select id="request-document" name="document" required>
          <option value="">Cargando documentos…</option>
        </select>
        <input type="hidden" id="request-price-value" name="price" value="" />
        <span class="field-error" aria-live="polite"></span>
      </div>
      <div class="payment-note">
        <p class="payment-title">💳 Tarifas y forma de pago</p>
        <ul class="payment-tariffs" id="request-tariffs"></ul>
        <p class="payment-bank">${BANK_DETAILS}</p>
        <p id="request-price" class="payment-selected" aria-live="polite">Cargando tarifas…</p>
      </div>
      <div class="form-step-actions"><button class="btn btn-navy" type="button" data-next="2">Continuar →</button></div>
    </section>

    <section class="form-step" data-step="2" hidden>
      <p class="form-step-hint" id="request-student-hint">Paso 2 de 3 · Datos de quien recibe los documentos</p>
      <div class="fr">
        <label for="request-student-name">Nombre completo</label>
        <input id="request-student-name" name="studentName" type="text" maxlength="120" placeholder="Nombre y apellidos" autocomplete="name" required />
        <span class="field-error" aria-live="polite"></span>
      </div>
      <div class="row2">
        <div class="fr">
          <label for="request-student-doc-type">Tipo de documento</label>
          <select id="request-student-doc-type" name="studentDocumentType" required>
            <option value="">Selecciona una opción</option>
            <option value="Registro Civil">Registro Civil</option>
            <option value="Tarjeta de Identidad">Tarjeta de Identidad</option>
            <option value="Cédula de Ciudadanía">Cédula de Ciudadanía</option>
          </select>
          <span class="field-error" aria-live="polite"></span>
        </div>
        <div class="fr">
          <label for="request-student-doc-number">Número de documento</label>
          <input id="request-student-doc-number" name="studentDocumentNumber" type="text" inputmode="numeric" pattern="[0-9]{6,12}" maxlength="12" autocomplete="off" placeholder="Solo números" required />
          <span class="field-error" aria-live="polite"></span>
        </div>
      </div>
      <div class="fr">
        <label for="request-student-grade" id="request-student-grade-label">Curso del cual desea solicitar el documento</label>
        <select id="request-student-grade" name="studentGrade" required>
          <option value="">Selecciona el curso</option>
          <option value="Preescolar">Preescolar</option>
          <option value="Primero">Primero</option>
          <option value="Segundo">Segundo</option>
          <option value="Tercero">Tercero</option>
          <option value="Cuarto">Cuarto</option>
          <option value="Quinto">Quinto</option>
          <option value="Sexto">Sexto</option>
          <option value="Séptimo">Séptimo</option>
          <option value="Octavo">Octavo</option>
          <option value="Noveno">Noveno</option>
          <option value="Décimo">Décimo</option>
          <option value="Once">Once</option>
          <option value="Aceleración del Aprendizaje">Aceleración del Aprendizaje</option>
        </select>
        <span class="field-error" aria-live="polite"></span>
      </div>
      <div class="row2">
        <div class="fr">
          <label for="request-email">Correo electrónico</label>
          <input id="request-email" name="email" type="email" maxlength="254" placeholder="correo@ejemplo.com" autocomplete="email" required />
          <span class="field-error" aria-live="polite"></span>
        </div>
        <div class="fr">
          <label for="request-student-phone">Teléfono móvil</label>
          <input id="request-student-phone" name="studentPhone" type="tel" inputmode="numeric" pattern="[0-9]{10}" maxlength="10" autocomplete="tel" placeholder="Ej.: 3001234567" required />
          <span class="field-error" aria-live="polite"></span>
        </div>
      </div>
      <div class="fr" id="request-bulletin-field" hidden>
        <label for="request-bulletin-period">Período del boletín</label>
        <select id="request-bulletin-period" name="bulletinPeriod">
          <option value="">Selecciona el período</option>
          <option value="Primer período">Primer período</option>
          <option value="Segundo período">Segundo período</option>
          <option value="Tercer período">Tercer período</option>
          <option value="Cuarto período">Cuarto período</option>
        </select>
        <span class="field-error" aria-live="polite"></span>
      </div>
      <div class="form-step-actions">
        <button class="btn btn-navy" type="button" data-back="1">← Atrás</button>
        <button class="btn btn-navy" type="button" data-next="3">Continuar →</button>
      </div>
    </section>

    <section class="form-step" data-step="3" hidden>
      <p class="form-step-hint">Paso 3 de 3 · Pago y envío</p>
      <div class="payment-note">
        <p class="payment-title">💳 Realiza el pago para continuar</p>
        <p class="payment-bank">${BANK_DETAILS}</p>
        <p class="payment-selected">El valor del documento se mostró en el paso 1. Conserva el comprobante para presentarlo en secretaría.</p>
      </div>
      <div class="request-consent-row">
        <input id="request-payment-confirmed" name="paymentConfirmed" type="checkbox" required />
        <label for="request-payment-confirmed">Confirmo que realicé el pago en la cuenta bancaria indicada.</label>
        <span class="field-error" aria-live="polite"></span>
      </div>
      <div class="fr captcha-block">
        <label for="request-captcha">Verificación de seguridad</label>
        <img id="request-captcha-image" class="captcha-image" alt="Código de verificación" />
        <input id="request-captcha" name="captchaAnswer" type="text" maxlength="4" autocomplete="off" placeholder="Escribe los 4 caracteres" class="captcha-input" required />
        <input id="request-captcha-token" name="captchaToken" type="hidden" />
        <button type="button" id="request-captcha-refresh" class="btn btn-navy">↻ Cambiar código</button>
        <span class="field-error" aria-live="polite"></span>
      </div>
      <div class="request-privacy-note">
      Al enviar, la información de este formulario se remite al correo institucional <a href="mailto:ieluiscarlosgalan@sedcasanare.gov.co">ieluiscarlosgalan@sedcasanare.gov.co</a>. Los datos se usarán para gestionar la solicitud y responder al correo indicado; la solicitud y la autorización quedarán registradas por la institución. Para consultar o ejercer tus derechos sobre los datos, escribe a esa misma dirección.
      </div>
      <div class="request-consent-row">
        <input id="request-consent" name="consent" type="checkbox" required />
        <label for="request-consent">Autorizo el tratamiento de mis datos personales para atender esta solicitud y conozco el aviso de privacidad anterior.</label>
        <span class="field-error" aria-live="polite"></span>
      </div>
      <div class="request-trap" aria-hidden="true">
        <label for="request-website">Deja este campo vacío</label>
        <input id="request-website" name="website" type="text" tabindex="-1" autocomplete="off" />
      </div>
      <p id="request-status" class="request-status" role="status" aria-live="polite"></p>
      <div class="form-step-actions">
        <button class="btn btn-navy" type="button" data-back="2">← Atrás</button>
        <button class="btn btn-green" id="request-submit" type="submit">Enviar solicitud</button>
      </div>
    </section>
  </form>`;

    const form = body.querySelector('#document-request-form');
    form?.addEventListener('submit', submitDocumentRequest);
    form?.addEventListener('click', event => {
        const next = event.target.closest('[data-next]');
        if (next) {
            const target = Number(next.dataset.next);
            if (validateRequestStep(target - 1)) showRequestStep(form, target);
            return;
        }
        const back = event.target.closest('[data-back]');
        if (back) showRequestStep(form, Number(back.dataset.back));
    });
    form?.addEventListener('input', event => {
        if (event.target.id === 'request-document-number' || event.target.id === 'request-student-doc-number') {
            event.target.value = event.target.value.replace(/\D/g, '').slice(0, 12);
        }
        if (event.target.id === 'request-student-phone') {
            event.target.value = event.target.value.replace(/\D/g, '').slice(0, 10);
        }
        const error = event.target.parentElement?.querySelector('.field-error');
        if (error) error.textContent = '';
    });

    const documentSelect = form?.querySelector('#request-document');
    const priceLabel = form?.querySelector('#request-price');
    const priceInput = form?.querySelector('#request-price-value');
    const tariffs = form?.querySelector('#request-tariffs');
    const requestedDocument = typeof options.document === 'string' ? options.document : '';
    let priceMap = {};

    const updatePrice = () => {
        const price = documentSelect ? priceMap[documentSelect.value] : undefined;
        if (priceInput) priceInput.value = Number.isFinite(price) ? String(price) : '';
        if (!documentSelect || !priceLabel) return;
        priceLabel.textContent = Number.isFinite(price)
            ? `Valor del documento seleccionado: ${formatPrice(price)}`
            : 'Selecciona un documento para ver su valor.';
    };

    // Solo se muestran en el frontend los documentos permitidos.
    const visibleDocumentNames = new Set(['Certificado Académico', 'Boletín de Notas', 'Diploma']);
    const fillCatalog = documents => {
        const visibleDocs = documents.filter(doc => visibleDocumentNames.has(doc.name));
        priceMap = Object.fromEntries(visibleDocs.map(doc => [doc.name, doc.price]));
        if (documentSelect) {
            documentSelect.replaceChildren();
            const placeholder = document.createElement('option');
            placeholder.value = '';
            placeholder.textContent = 'Selecciona un documento';
            documentSelect.appendChild(placeholder);
            visibleDocs.forEach(doc => {
                const option = document.createElement('option');
                option.value = doc.name;
                option.textContent = doc.name;
                documentSelect.appendChild(option);
            });
            if (requestedDocument && priceMap[requestedDocument] !== undefined) {
                documentSelect.value = requestedDocument;
            }
        }
        if (tariffs) {
            tariffs.replaceChildren();
            visibleDocs.forEach(doc => {
                const item = document.createElement('li');
                item.textContent = doc.name + ': ';
                const strong = document.createElement('strong');
                strong.textContent = formatPrice(doc.price);
                item.appendChild(strong);
                tariffs.appendChild(item);
            });
        }
        updatePrice();
        configureStudentFields();
    };

    documentSelect?.addEventListener('change', () => {
        updatePrice();
        configureStudentFields();
    });

    loadDocumentCatalog()
        .then(fillCatalog)
        .catch(() => {
            if (priceLabel) priceLabel.textContent = 'No se pudieron cargar las tarifas. Recarga la página o consúltalas en secretaría.';
            if (tariffs) tariffs.replaceChildren();
            if (documentSelect) {
                documentSelect.replaceChildren();
                const option = document.createElement('option');
                option.value = '';
                option.textContent = 'Tarifas no disponibles';
                documentSelect.appendChild(option);
            }
        });
    form?.querySelector('#request-captcha-refresh')?.addEventListener('click', refreshDocumentCaptcha);
    refreshDocumentCaptcha();

    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    body.querySelector('input')?.focus();
}

// Modal: aviso emergente con el radicado
function openRadicadoModal(codigo, esFormulario) {
    const overlay = document.getElementById('radicado-modal');
    if (!overlay) return;
    closeModal();
    const radicado = codigo === undefined || codigo === null || codigo === '' ? 'N/A' : String(codigo);
    const titulo = esFormulario ? 'Solicitud registrada' : 'Solicitud enviada';
    const mensaje = esFormulario
        ? 'La institución verificará el pago y enviará el documento al correo indicado.'
        : 'Tu solicitud ha sido enviada con éxito';

    document.getElementById('radicado-modal-title').textContent = titulo;
    document.getElementById('radicado-modal-message').textContent = mensaje;
    document.getElementById('radicado-modal-code').value = radicado;
    document.getElementById('radicado-modal-copy-status').textContent = '';

    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');

    const input = document.getElementById('radicado-modal-code');
    if (input) {
        input.select();
        input.setSelectionRange(0, input.value.length);
    }

    const btnCopy = document.getElementById('radicado-modal-copy');
    if (btnCopy) {
        btnCopy.replaceWith(btnCopy.cloneNode(true));
        const nuevoBtn = document.getElementById('radicado-modal-copy');
        nuevoBtn.onclick = () => {
            navigator.clipboard.writeText(radicado).then(() => {
                const estatus = document.getElementById('radicado-modal-copy-status');
                if (estatus) estatus.textContent = 'Copiado al portapapeles';
            });
        };
    }

    const closeRadicado = () => {
        overlay.classList.remove('open');
        overlay.setAttribute('aria-hidden', 'true');
        modalReturnFocus?.focus();
    };

    const okBtn = document.getElementById('radicado-modal-ok');
    if (okBtn) {
        okBtn.onclick = closeRadicado;
    }
    const closeBtn = document.getElementById('radicado-modal-close');
    if (closeBtn) {
        closeBtn.onclick = closeRadicado;
    }

    const escHandler = (e) => {
        if (e.key === 'Escape') {
            closeRadicado();
            document.removeEventListener('keydown', escHandler);
        }
    };
    document.addEventListener('keydown', escHandler);
}

// Cerrar con clic en el overlay (fuera del modal)
document.getElementById('radicado-modal')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) {
        document.getElementById('radicado-modal').classList.remove('open');
        document.getElementById('radicado-modal').setAttribute('aria-hidden', 'true');
    }
});

async function submitDocumentRequest(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!validateRequestStep(3)) return;
    const status = form.querySelector('#request-status');
    const submitButton = form.querySelector('#request-submit');
    const formData = new FormData(form);
    const studentName = formData.get('studentName');
    const studentDocumentType = formData.get('studentDocumentType');
    const studentDocumentNumber = formData.get('studentDocumentNumber');
    const requestedDocument = formData.get('document');
    const isBulletin = requestedDocument === 'Boletín de Notas';
    const payload = {
        name: studentName,
        documentType: studentDocumentType,
        documentNumber: studentDocumentNumber,
        studentName,
        studentDocumentType,
        studentDocumentNumber,
        studentGrade: formData.get('studentGrade'),
        studentPhone: formData.get('studentPhone'),
        bulletinPeriod: isBulletin ? formData.get('bulletinPeriod') : '',
        document: requestedDocument,
        price: formData.get('price'),
        email: formData.get('email'),
        paymentConfirmed: formData.get('paymentConfirmed') === 'on',
        consent: formData.get('consent') === 'on',
        website: formData.get('website'),
        captchaToken: formData.get('captchaToken'),
        captchaAnswer: formData.get('captchaAnswer')
    };

    status.textContent = 'Enviando la solicitud y el correo de notificación. Esto puede tardar hasta un minuto…';
    status.classList.remove('is-error');
    submitButton.disabled = true;

    try {
        const response = await fetch(API_BASE + '/api/document-requests', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'No se pudo guardar la solicitud.');

        if (result.discarded) {
            status.textContent = 'No se registró la solicitud por un posible envío automático.';
            status.classList.remove('is-error');
            return;
        }

        const codigo = result.id ? String(result.id) : 'N/A';
        form.reset();
        showRequestStep(form, 1);
        configureStudentFields();
        refreshDocumentCaptcha();

        // Mostrar el radicado en modal emergente.
        openRadicadoModal(codigo, true);

    } catch (error) {
        if (/tarifa|precio/i.test(error.message || '')) {
            loadDocumentCatalog(true).catch(() => {});
        }
        status.textContent = error.message || 'No se pudo conectar con el servidor. Intenta de nuevo.';
        status.classList.add('is-error');
        refreshDocumentCaptcha();
    } finally {
        submitButton.disabled = false;
    }
    // Solicitud registrada con éxito
}

function closeModal() {
    const overlay = document.getElementById('modal-overlay');
    if (!overlay) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    modalReturnFocus?.focus();
}

function closeIfBack(event) {
    if (event.target === event.currentTarget) closeModal();
}

async function submitPQRS(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = document.getElementById('pqrs-status');
    const button = document.getElementById('pqrs-submit');
    const formData = new FormData(form);
    const payload = {
        requestType: formData.get('requestType'),
        name: formData.get('name'),
        email: formData.get('email'),
        phone: formData.get('phone'),
        relationship: formData.get('relationship'),
        description: formData.get('description'),
        website: formData.get('website')
    };
    if (!payload.requestType) {
        status.textContent = 'Selecciona primero el tipo de solicitud.';
        status.classList.add('is-error');
        return;
    }
    const emailValido = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email || '');
    const phoneValido = /^\d{10}$/.test(payload.phone || '');
    if (!emailValido || !phoneValido) {
        status.textContent = !emailValido
            ? 'Escribe un correo electrónico válido.'
            : 'Escribe un número de celular de 10 dígitos.';
        status.classList.add('is-error');
        return;
    }
    status.textContent = 'Enviando la solicitud y el correo de notificación. Esto puede tardar hasta un minuto…';
    status.classList.remove('is-error');
    button.disabled = true;
    try {
        const response = await fetch(API_BASE + '/api/pqrs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'No se pudo enviar la solicitud.');
        if (result.discarded) {
            status.textContent = 'No se registró la solicitud por un posible envío automático.';
            return;
        }
        const codigo = result.id || 'N/A';
        form.reset();

        // Mostrar el radicado en modal emergente.
        openRadicadoModal(codigo, false);

    } catch (error) {
        status.textContent = error.message || 'No se pudo conectar con el servidor. Intenta de nuevo.';
        status.classList.add('is-error');
    } finally {
        button.disabled = false;
    }
}

async function submitContact(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = document.getElementById('contact-status');
    const button = document.getElementById('contact-submit');
    const formData = new FormData(form);
    const payload = {
        name: formData.get('name'),
        email: formData.get('email'),
        subject: formData.get('subject'),
        message: formData.get('message'),
        website: formData.get('website')
    };
    status.textContent = 'Enviando el mensaje y el correo de notificación. Esto puede tardar hasta un minuto…';
    status.classList.remove('is-error');
    const contactEmailValido = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email || '');
    if (!contactEmailValido) {
        status.textContent = 'Escribe un correo electrónico válido.';
        status.classList.add('is-error');
        return;
    }
    button.disabled = true;
    try {
        const response = await fetch(API_BASE + '/api/contact', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'No se pudo enviar el mensaje.');
        if (result.discarded) {
            status.textContent = 'No se registró el mensaje por un posible envío automático.';
            return;
        }
        const codigo = result.id || 'N/A';
        form.reset();
        // Mostrar el radicado en modal emergente.
        openRadicadoModal(codigo, false);
    } catch (error) {
        status.textContent = error.message || 'No se pudo conectar con el servidor. Intenta de nuevo.';
        status.classList.add('is-error');
    } finally {
        button.disabled = false;
    }
}

async function submitBoletin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = document.getElementById('boletin-status');
    const button = document.getElementById('boletin-submit');
    const formData = new FormData(form);
    const payload = {
        studentName: formData.get('studentName'),
        studentDocumentType: formData.get('studentDocumentType'),
        studentDocumentNumber: formData.get('studentDocumentNumber'),
        grade: formData.get('grade'),
        period: formData.get('period'),
        email: formData.get('email'),
        paymentConfirmed: formData.get('paymentConfirmed') === 'on',
        website: formData.get('website')
    };
    const boletinEmailValido = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(payload.email || '');
    if (!boletinEmailValido) {
        status.textContent = 'Escribe un correo electrónico válido.';
        status.classList.add('is-error');
        return;
    }
    status.textContent = 'Enviando la solicitud y el correo de notificación. Esto puede tardar hasta un minuto…';
    status.classList.remove('is-error');
    button.disabled = true;
    try {
        const response = await fetch(API_BASE + '/api/boletin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'No se pudo enviar la solicitud.');
        if (result.discarded) {
            status.textContent = 'No se registró la solicitud por un posible envío automático.';
            return;
        }
        const codigo = result.id || 'N/A';
        form.reset();

        // Mostrar el radicado en modal emergente.
        openRadicadoModal(codigo, false);
    } catch (error) {
        status.textContent = error.message || 'No se pudo conectar con el servidor.';
        status.classList.add('is-error');
    } finally {
        button.disabled = false;
    }
}

document.getElementById('boletin-submit')?.addEventListener('click', () => openModal({ document: 'Boletín de Notas' }));

async function consultarRadicado() {
    const input = document.getElementById('radicado-input');
    const result = document.getElementById('radicado-result');
    if (!input || !result) return;
    const radicado = input.value.trim();
    if (!radicado) {
        result.textContent = 'Escribe un número de radicado.';
        result.classList.add('is-error');
        return;
    }
    result.textContent = 'Consultando…';
    result.classList.remove('is-error');
    try {
        let response = await fetch(`${API_BASE}/api/pqrs/${encodeURIComponent(radicado)}`);
        let data = await response.json().catch(() => ({}));
        if (!response.ok && response.status === 404) {
            response = await fetch(`${API_BASE}/api/document-requests/${encodeURIComponent(radicado)}`);
            data = await response.json().catch(() => ({}));
        }
        if (!response.ok) throw new Error(data.error || 'No se encontró el radicado.');
        result.textContent = `Radicado ${data.radicado} · ${data.tipo} · Estado: ${data.estado} · Recibido: ${new Date(data.fecha).toLocaleDateString('es-CO')}`;
    } catch (error) {
        result.textContent = error.message || 'No se pudo consultar.';
        result.classList.add('is-error');
    }
}

document.getElementById('radicado-search')?.addEventListener('click', consultarRadicado);

function avisarFormularioSinEnvio(event, nombre) {
    event.preventDefault();
    if (nombre === 'PQRS') {
        const tipo = document.getElementById('pqrs-tipo');
        if (tipo && !tipo.value) {
            tipo.setCustomValidity('Selecciona un tipo de solicitud antes de continuar.');
            tipo.reportValidity();
            return;
        }
    }
    mostrarToast(`El formulario de ${nombre} es una demostración; no se enviaron datos.`);
}

window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.getElementById('modal-overlay')?.classList.contains('open')) {
        closeModal();
    }
});

// ======================================================
// DESCARGA DEL MANUAL DE CONVIVENCIA
// ======================================================
// El atributo download del <a> ya dispara la descarga real del archivo;
// esta función solo agrega la retroalimentación visual del botón y un toast.
function descargarManual(el) {
    if (!el || el.classList.contains('descargando')) return; // evita doble clic mientras anima

    const textoSpan = el.querySelector('.dl-text');
    const iconoSpan = el.querySelector('.dl-icon');
    if (!textoSpan || !iconoSpan) return;
    const textoOriginal = textoSpan.textContent;
    const iconoOriginal = iconoSpan.textContent;

    el.classList.add('descargando');
    iconoSpan.textContent = '✓';
    textoSpan.textContent = 'Descargando...';

    mostrarToast('📥 Descargando Manual de Convivencia 2025...');

    setTimeout(() => {
        el.classList.remove('descargando');
        iconoSpan.textContent = iconoOriginal;
        textoSpan.textContent = textoOriginal;
    }, 2200);
}

// Toast de confirmación reutilizable
function mostrarToast(mensaje) {
    let toast = document.getElementById('toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'toast';
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        toast.setAttribute('aria-atomic', 'true');
        document.body.appendChild(toast);
    }
    toast.textContent = mensaje;
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), 2600);
}
// ======================================================
// GALERÍA DE ÁLBUMES (almacenamiento local del navegador)
// ======================================================
const GALLERY_DB_NAME = 'luca-gallery-v1';
const GALLERY_MAX_BYTES = 25 * 1024 * 1024;
// La API se sirve a través del mismo origen: el frontend reenvía /api/* al backend.
const API_BASE = '';

// Datos de la cuenta institucional para el pago por transferencia.
const BANK_DETAILS = 'Banco Agrario · Cuenta de Ahorros N° 086300028431';

// Tarifas institucionales: se solicitan al backend, que es la fuente de verdad.
let documentCatalogCache = null;
let documentCatalogPromise = null;

function loadDocumentCatalog(force = false) {
    if (force) {
        documentCatalogCache = null;
        documentCatalogPromise = null;
    }
    if (documentCatalogCache) return Promise.resolve(documentCatalogCache);
    if (documentCatalogPromise) return documentCatalogPromise;
    documentCatalogPromise = fetch(API_BASE + '/api/document-prices', { headers: { Accept: 'application/json' } })
        .then(response => {
            if (!response.ok) throw new Error('No se pudieron cargar las tarifas.');
            return response.json();
        })
        .then(result => {
            const documents = Array.isArray(result.documents)
                ? result.documents
                    .filter(doc => doc && typeof doc.name === 'string' && Number.isFinite(doc.price))
                    .map(doc => ({ name: doc.name, price: doc.price }))
                : [];
            if (!documents.length) throw new Error('El catálogo de tarifas está vacío.');
            documentCatalogCache = documents;
            return documents;
        })
        .catch(error => {
            documentCatalogPromise = null;
            throw error;
        });
    return documentCatalogPromise;
}

// Cursos ofrecidos por la institución.
const STUDENT_GRADES = Object.freeze([
    'Preescolar', 'Primero', 'Segundo', 'Tercero', 'Cuarto', 'Quinto', 'Sexto',
    'Séptimo', 'Octavo', 'Noveno', 'Décimo', 'Once', 'Aceleración del Aprendizaje'
]);

// El diploma solo se entrega en Preescolar, Quinto y Once.
const DIPLOMA_GRADES = Object.freeze(['Preescolar', 'Quinto', 'Once']);

function formatPrice(value) {
    return '$' + new Intl.NumberFormat('es-CO').format(value);
}

function documentNumberEsValido(numero) {
    return /^\d{6,12}$/.test(numero);
}

function configureStudentFields() {
    const form = document.getElementById('document-request-form');
    if (!form) return;
    const documentSelect = form.querySelector('#request-document');
    const typeSelect = form.querySelector('#request-student-doc-type');
    const gradeLabel = form.querySelector('#request-student-grade-label');
    const hint = form.querySelector('#request-student-hint');
    const bulletinField = form.querySelector('#request-bulletin-field');
    const bulletinSelect = form.querySelector('#request-bulletin-period');
    if (!documentSelect || !typeSelect) return;

    const isBulletin = documentSelect.value === 'Boletín de Notas';
    const isAcademic = documentSelect.value === 'Certificado Académico';
    const isDiploma = documentSelect.value === 'Diploma';
    const allowed = ['Registro Civil', 'Tarjeta de Identidad', 'Cédula de Ciudadanía'];
    const previous = typeSelect.value;
    typeSelect.innerHTML = '<option value="">Selecciona una opción</option>' +
        allowed.map(value => `<option value="${value}">${value}</option>`).join('');
    if (allowed.includes(previous)) typeSelect.value = previous;

    const gradeSelect = form.querySelector('#request-student-grade');
    if (gradeSelect) {
        const previousGrade = gradeSelect.value;
        const grades = isDiploma ? DIPLOMA_GRADES : STUDENT_GRADES;
        gradeSelect.innerHTML = '<option value="">Selecciona el curso</option>' +
            grades.map(value => `<option value="${value}">${value}</option>`).join('');
        if (grades.includes(previousGrade)) gradeSelect.value = previousGrade;
    }

    if (gradeLabel) {
        gradeLabel.textContent = isDiploma
            ? 'Grado del cual se entrega el diploma (Preescolar, Quinto u Once)'
            : isBulletin
                ? 'Curso del cual desea solicitar el boletín'
                : isAcademic
                    ? 'Curso sobre el cual se solicita el certificado académico'
                    : 'Curso del cual desea solicitar el documento';
    }
    if (bulletinField) bulletinField.hidden = !isBulletin;
    if (bulletinSelect) {
        bulletinSelect.required = isBulletin;
        if (!isBulletin) bulletinSelect.value = '';
    }
    if (hint) hint.textContent = isAcademic
        ? 'Paso 2 de 3 · Datos de quien recibe el certificado académico'
        : isBulletin
            ? 'Paso 2 de 3 · Datos de quien recibe el boletín de notas'
            : isDiploma
                ? 'Paso 2 de 3 · Datos de quien recibe el diploma'
                : 'Paso 2 de 3 · Datos de quien recibe los documentos';
}

async function refreshDocumentCaptcha() {
    const form = document.getElementById('document-request-form');
    if (!form) return;
    const image = form.querySelector('#request-captcha-image');
    const tokenInput = form.querySelector('#request-captcha-token');
    const answerInput = form.querySelector('#request-captcha');
    try {
        const response = await fetch(API_BASE + '/api/captcha');
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'No se pudo cargar la verificación.');
        if (tokenInput) tokenInput.value = result.token;
        if (image) image.src = result.image;
        if (answerInput) answerInput.value = '';
    } catch (error) {
        mostrarToast(error.message || 'No se pudo cargar la verificación.');
    }
}
let galleryAdminSession = false;

function galleryAuthHeaders() {
    return { 'Content-Type': 'application/json' };
}

function gallerySetAdminVisible() {
    const login = document.getElementById('gallery-admin-login');
    const panel = document.getElementById('gallery-admin-panel');
    const newsAdmin = document.getElementById('news-admin');
    const heroLogin = document.getElementById('hero-admin-login');
    const heroLogout = document.getElementById('hero-admin-logout');
    const tabSolicitudes = document.getElementById('tab-solicitudes');
    if (heroLogin) heroLogin.hidden = galleryAdminSession;
    if (heroLogout) heroLogout.hidden = !galleryAdminSession;
    if (login) login.hidden = galleryAdminSession;
    if (panel) panel.hidden = !galleryAdminSession;
    if (newsAdmin) newsAdmin.hidden = !galleryAdminSession;
    if (tabSolicitudes) tabSolicitudes.hidden = !galleryAdminSession;
    loadSubmissions();
}

// La cookie HttpOnly es la única fuente de verdad: se comprueba contra la API.
async function gallerySyncSession() {
    try {
        const response = await fetch(API_BASE + '/api/news', {
            headers: galleryAuthHeaders(),
            credentials: 'include'
        });
        galleryAdminSession = response.ok;
    } catch (error) {
        galleryAdminSession = false;
    }
    gallerySetAdminVisible();
}

async function galleryAdminLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = document.getElementById('gallery-login-status');
    const passwordInput = document.getElementById('gallery-admin-password');
    const password = passwordInput ? passwordInput.value : '';
    if (status) { status.textContent = 'Ingresando…'; status.classList.remove('is-error'); }
    try {
        const response = await fetch(API_BASE + '/api/gallery/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ password })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            if (status) { status.textContent = result.error || 'No se pudo ingresar.'; status.classList.add('is-error'); }
            return;
        }
        galleryAdminSession = true;
        if (status) { status.textContent = 'Sesión de administrador iniciada.'; status.classList.remove('is-error'); }
        gallerySetAdminVisible();
        closeAdminLoginModal();
        await refreshGallery();
    } catch (error) {
        if (status) { status.textContent = error.message || 'No se pudo conectar con el servidor.'; status.classList.add('is-error'); }
    }
}

function galleryAdminLogout() {
    galleryAdminSession = false;
    fetch(API_BASE + '/api/gallery/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    gallerySetAdminVisible();
    refreshGallery();
}

function galleryFileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
        reader.readAsDataURL(file);
    });
}
const GALLERY_CATEGORIES = {
    documentos: {
        title: 'Documentos',
        accept: '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv'
    },
    videos: {
        title: 'Videos',
        accept: 'video/*,.mp4,.mov,.webm,.ogg'
    },
    fotos: {
        title: 'Fotos',
        accept: 'image/*'
    }
};
let galleryDatabase = null;
let galleryActiveCategory = 'fotos';
const galleryObjectUrls = new Set();

function openGalleryDatabase() {
    if (galleryDatabase) return Promise.resolve(galleryDatabase);
    return new Promise((resolve, reject) => {
        if (!window.indexedDB) {
            reject(new Error('Este navegador no permite guardar la galería localmente.'));
            return;
        }
        const request = window.indexedDB.open(GALLERY_DB_NAME, 1);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('albums')) {
                db.createObjectStore('albums', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('items')) {
                const items = db.createObjectStore('items', { keyPath: 'id' });
                items.createIndex('albumId', 'albumId', { unique: false });
            }
        };
        request.onsuccess = () => {
            galleryDatabase = request.result;
            galleryDatabase.onversionchange = () => galleryDatabase.close();
            resolve(galleryDatabase);
        };
        request.onerror = () => reject(request.error || new Error('No se pudo abrir la galería.'));
    });
}

function galleryReadAll(storeName) {
    return openGalleryDatabase().then(db => new Promise((resolve, reject) => {
        const request = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    }));
}

function galleryReadItems(albumId) {
    return openGalleryDatabase().then(db => new Promise((resolve, reject) => {
        const store = db.transaction('items', 'readonly').objectStore('items');
        const request = store.index('albumId').getAll(albumId);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    }));
}

function gallerySaveAlbum(album, files) {
    return openGalleryDatabase().then(db => new Promise((resolve, reject) => {
        const transaction = db.transaction(['albums', 'items'], 'readwrite');
        transaction.objectStore('albums').add(album);
        files.forEach(file => {
            transaction.objectStore('items').add({
                id: galleryCreateId(),
                albumId: album.id,
                name: file.name,
                type: file.type || 'application/octet-stream',
                size: file.size,
                blob: new Blob([file], { type: file.type || 'application/octet-stream' })
            });
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('No se pudo guardar el álbum.'));
        transaction.onabort = () => reject(transaction.error || new Error('Se canceló el guardado del álbum.'));
    }));
}

function galleryDeleteAlbum(albumId) {
    return openGalleryDatabase().then(db => new Promise((resolve, reject) => {
        const transaction = db.transaction(['albums', 'items'], 'readwrite');
        transaction.objectStore('albums').delete(albumId);
        const cursorRequest = transaction.objectStore('items').index('albumId').openCursor(albumId);
        cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (cursor) {
                cursor.delete();
                cursor.continue();
            }
        };
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error || new Error('No se pudo eliminar el álbum.'));
    }));
}

function galleryCreateId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
    }
    return 'gal-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

function galleryFormatSize(size) {
    if (size < 1024 * 1024) return Math.max(1, Math.round(size / 1024)) + ' KB';
    return (size / (1024 * 1024)).toFixed(1) + ' MB';
}

function galleryFileIsAllowed(category, file) {
    const extension = file.name.toLowerCase().split('.').pop();
    if (category === 'fotos') {
        return file.type.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif'].includes(extension);
    }
    if (category === 'videos') {
        return file.type.startsWith('video/') || ['mp4', 'mov', 'webm', 'ogg', 'm4v'].includes(extension);
    }
    return ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv'].includes(extension);
}

function galleryReleaseObjectUrls() {
    galleryObjectUrls.forEach(url => URL.revokeObjectURL(url));
    galleryObjectUrls.clear();
}

function galleryCreateMedia(item, albumTitle) {
    const url = URL.createObjectURL(item.blob);
    galleryObjectUrls.add(url);
    const media = document.createElement('figure');
    media.className = 'gallery-media';
    if (item.type.startsWith('image/')) {
        const image = document.createElement('img');
        image.src = url;
        image.alt = albumTitle + ': ' + item.name;
        image.loading = 'lazy';
        media.appendChild(image);
    } else if (item.type.startsWith('video/')) {
        const video = document.createElement('video');
        video.src = url;
        video.controls = true;
        video.preload = 'metadata';
        video.setAttribute('aria-label', item.name);
        media.appendChild(video);
    } else {
        const link = document.createElement('a');
        link.className = 'gallery-document-link';
        link.href = url;
        link.download = item.name;
        link.textContent = '📄 ' + item.name;
        media.appendChild(link);
    }
    const fileInfo = document.createElement('figcaption');
    fileInfo.textContent = galleryFormatSize(item.size);
    media.appendChild(fileInfo);
    return media;
}

async function galleryRenderAlbum(album) {
    const card = document.createElement('article');
    card.className = 'gallery-album-card';
    const header = document.createElement('div');
    header.className = 'gallery-album-header';
    const titleGroup = document.createElement('div');
    const title = document.createElement('h4');
    title.textContent = album.title;
    const author = document.createElement('p');
    author.textContent = 'Por ' + album.teacher + ' · ' + new Date(album.createdAt).toLocaleDateString('es-CO');
    titleGroup.append(title, author);
    const category = document.createElement('span');
    category.className = 'gallery-album-category';
    category.textContent = (GALLERY_CATEGORIES[album.category] || GALLERY_CATEGORIES.fotos).title;
    header.append(titleGroup, category);
    card.appendChild(header);

    const mediaGrid = document.createElement('div');
    mediaGrid.className = 'gallery-media-grid';
    const items = await galleryReadItems(album.id);
    items.forEach(item => mediaGrid.appendChild(galleryCreateMedia(item, album.title)));
    if (items.length) card.appendChild(mediaGrid);

    const footer = document.createElement('div');
    footer.className = 'gallery-album-footer';
    const fileCount = document.createElement('span');
    fileCount.textContent = items.length + (items.length === 1 ? ' archivo' : ' archivos');
    const removeButton = document.createElement('button');
    removeButton.type = 'button';
    removeButton.className = 'gallery-delete';
    removeButton.dataset.albumId = album.id;
    removeButton.textContent = 'Eliminar álbum';
    footer.append(fileCount, removeButton);
    card.appendChild(footer);
    return card;
}

async function refreshGallery() {
    const list = document.getElementById('gallery-albums');
    const empty = document.getElementById('gallery-empty');
    if (!list || !empty) return;
    galleryReleaseObjectUrls();
    list.replaceChildren();

    let serverAlbums = [];
    let localAlbums = [];
    try {
        const response = await fetch(API_BASE + '/api/gallery/public-albums');
        const result = await response.json().catch(() => ({}));
        if (response.ok) serverAlbums = (result.albums || []).map(album => ({ ...album, source: 'server' }));
    } catch (error) {
        console.warn('No se pudieron cargar los álbumes públicos.', error);
    }
    if (!galleryAdminSession) {
        try {
            localAlbums = (await galleryReadAll('albums')).map(album => ({ ...album, source: 'local' }));
        } catch (error) {
            console.warn('No se pudo abrir la galería local.', error);
        }
    }

    const albums = serverAlbums.concat(localAlbums);
    const counts = { documentos: 0, videos: 0, fotos: 0 };
    albums.forEach(album => { counts[album.category] = (counts[album.category] || 0) + 1; });
    Object.keys(counts).forEach(category => {
        const counter = document.getElementById('count-' + category);
        if (counter) counter.textContent = counts[category];
    });

    const visibleAlbums = albums
        .filter(album => album.category === galleryActiveCategory)
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const categoryTitle = GALLERY_CATEGORIES[galleryActiveCategory].title;
    const resultsTitle = document.getElementById('gallery-results-title');
    const albumCount = document.getElementById('gallery-album-count');
    if (resultsTitle) resultsTitle.textContent = 'Álbumes de ' + categoryTitle.toLowerCase();
    if (albumCount) albumCount.textContent = visibleAlbums.length + (visibleAlbums.length === 1 ? ' álbum' : ' álbumes');
    empty.hidden = visibleAlbums.length > 0;
    for (const album of visibleAlbums) {
        if (album.source === 'server') {
            list.appendChild(await galleryRenderServerAlbum(album, galleryAdminSession));
        } else {
            list.appendChild(await galleryRenderAlbum(album));
        }
    }
}

async function galleryLoadServerAlbums(list, empty) {
    try {
        const response = await fetch(API_BASE + '/api/gallery/albums?category=' + encodeURIComponent(galleryActiveCategory), { headers: galleryAuthHeaders(), credentials: 'include' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'No se pudo cargar los álbumes.');
        const albums = result.albums || [];
        empty.hidden = albums.length > 0;
        list.replaceChildren();
        for (const album of albums) {
            list.appendChild(await galleryRenderServerAlbum(album));
        }
    } catch (error) {
        empty.hidden = false;
        empty.textContent = 'No fue posible cargar los álbumes. ' + error.message;
    }
}

async function galleryRenderServerAlbum(album, admin = false) {
    const card = document.createElement('article');
    card.className = 'gallery-album-card';
    const header = document.createElement('div');
    header.className = 'gallery-album-header';
    const titleGroup = document.createElement('div');
    const title = document.createElement('h4');
    title.textContent = album.title;
    const author = document.createElement('p');
    author.textContent = 'Por ' + album.teacher + ' · ' + new Date(album.createdAt).toLocaleDateString('es-CO');
    titleGroup.append(title, author);
    const category = document.createElement('span');
    category.className = 'gallery-album-category';
    category.textContent = (GALLERY_CATEGORIES[album.category] || GALLERY_CATEGORIES.fotos).title;
    header.append(titleGroup, category);
    card.appendChild(header);

    if (admin) {
        const controls = document.createElement('div');
        controls.className = 'gallery-album-controls';

        const renameButton = document.createElement('button');
        renameButton.type = 'button';
        renameButton.className = 'btn btn-navy gallery-album-action';
        renameButton.textContent = '✏️ Cambiar nombre';
        renameButton.addEventListener('click', () => galleryRenameAlbum(album, title));

        const addButton = document.createElement('button');
        addButton.type = 'button';
        addButton.className = 'btn btn-green gallery-album-action';
        addButton.textContent = '＋ Agregar fotos';
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.multiple = true;
        fileInput.hidden = true;
        fileInput.accept = (GALLERY_CATEGORIES[album.category] || GALLERY_CATEGORIES.fotos).accept;
        fileInput.addEventListener('change', () => {
            galleryAddFiles(album, fileInput.files);
            fileInput.value = '';
        });
        addButton.addEventListener('click', () => fileInput.click());

        const deleteAlbumButton = document.createElement('button');
        deleteAlbumButton.type = 'button';
        deleteAlbumButton.className = 'btn btn-navy gallery-album-action';
        deleteAlbumButton.textContent = '🗑 Eliminar álbum';
        deleteAlbumButton.dataset.albumId = album.id;
        deleteAlbumButton.addEventListener('click', async () => {
            if (!window.confirm('¿Eliminar el álbum "' + album.title + '" y todos sus archivos?')) return;
            try {
                const response = await fetch(`${API_BASE}/api/gallery/albums/${encodeURIComponent(album.id)}`, {
                    method: 'DELETE',
                    headers: galleryAuthHeaders(),
                    credentials: 'include'
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.error || 'No se pudo eliminar el álbum.');
                mostrarToast('Álbum eliminado.');
                await refreshGallery();
            } catch (error) {
                mostrarToast(error.message || 'No se pudo eliminar el álbum.');
            }
        });

        controls.append(renameButton, addButton, deleteAlbumButton, fileInput);
        card.appendChild(controls);
    }

    const mediaGrid = document.createElement('div');
    mediaGrid.className = 'gallery-media-grid';
    const items = [];
    for (const file of album.files || []) {
        const item = await galleryCreateServerMedia(album.id, file, admin);
        if (item) items.push(item);
    }
    items.forEach(item => mediaGrid.appendChild(item));
    if (items.length) card.appendChild(mediaGrid);

    const footer = document.createElement('div');
    footer.className = 'gallery-album-footer';
    const fileCount = document.createElement('span');
    fileCount.textContent = items.length + (items.length === 1 ? ' archivo' : ' archivos');
    footer.appendChild(fileCount);
    card.appendChild(footer);
    return card;
}

async function galleryCreateServerMedia(albumId, file, admin = false) {
    const basePath = admin ? '/api/gallery/albums' : '/api/gallery/public-albums';
    const url = `${API_BASE}${basePath}/${encodeURIComponent(albumId)}/files/${encodeURIComponent(file.name)}`;
    const media = document.createElement('figure');
    media.className = 'gallery-media';
    const type = file.type || 'image/jpeg';
    if (type.startsWith('image/')) {
        const image = document.createElement('img');
        image.src = url;
        image.alt = file.name;
        image.loading = 'lazy';
        media.appendChild(image);
    } else if (type.startsWith('video/')) {
        const video = document.createElement('video');
        video.src = url;
        video.controls = true;
        video.preload = 'metadata';
        video.setAttribute('aria-label', file.name);
        media.appendChild(video);
    } else {
        const link = document.createElement('a');
        link.className = 'gallery-document-link';
        link.href = url;
        link.download = file.name;
        link.textContent = '📄 ' + file.name;
        media.appendChild(link);
    }
    const fileInfo = document.createElement('figcaption');
    fileInfo.textContent = galleryFormatSize(file.size || 0);
    media.appendChild(fileInfo);
    if (admin) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'gallery-file-delete';
        remove.dataset.albumId = albumId;
        remove.dataset.fileName = file.name;
        remove.textContent = '✕ Eliminar archivo';
        media.appendChild(remove);
    }
    return media;
}

async function galleryRenameAlbum(album, titleElement) {
    const nuevo = window.prompt('Nuevo nombre del álbum:', album.title);
    if (nuevo === null) return;
    const title = nuevo.trim();
    if (!title) {
        mostrarToast('El nombre del álbum no puede estar vacío.');
        return;
    }
    try {
        const response = await fetch(`${API_BASE}/api/gallery/albums/${encodeURIComponent(album.id)}`, {
            method: 'PATCH',
            headers: galleryAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ title })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'No se pudo cambiar el nombre.');
        album.title = title;
        titleElement.textContent = title;
        mostrarToast('Nombre del álbum actualizado.');
    } catch (error) {
        mostrarToast(error.message || 'No se pudo cambiar el nombre.');
    }
}

async function galleryAddFiles(album, fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if ((album.files || []).length + files.length > 10) {
        mostrarToast('El álbum no puede superar los 10 archivos.');
        return;
    }
    if (files.some(file => !galleryFileIsAllowed(album.category, file))) {
        mostrarToast('Hay archivos que no corresponden a la categoría del álbum.');
        return;
    }
    try {
        const payloads = [];
        for (const file of files) {
            payloads.push({ name: file.name, type: file.type || 'image/jpeg', base64: await galleryFileToBase64(file) });
        }
        const response = await fetch(`${API_BASE}/api/gallery/albums/${encodeURIComponent(album.id)}/files`, {
            method: 'POST',
            headers: galleryAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ files: payloads })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'No se pudieron agregar los archivos.');
        album.files = result.files;
        mostrarToast('Archivos agregados al álbum.');
        await refreshGallery();
    } catch (error) {
        mostrarToast(error.message || 'No se pudieron agregar los archivos.');
    }
}

function createNewsElement(item) {
    const newsItem = document.createElement('div');
    newsItem.className = 'news-item';
    const nd = document.createElement('div');
    nd.className = 'nd';
    const day = document.createElement('div');
    day.className = 'day';
    day.textContent = String(new Date(item.createdAt).getDate());
    const mon = document.createElement('div');
    mon.className = 'mon';
    const monthsEs = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    mon.textContent = monthsEs[new Date(item.createdAt).getMonth()] || '';
    nd.appendChild(day);
    nd.appendChild(mon);
    const nc = document.createElement('div');
    nc.className = 'nc';
    const title = document.createElement('h4');
    title.textContent = item.title;
    const summary = document.createElement('p');
    summary.textContent = item.summary;
    const tag = document.createElement('span');
    tag.className = 'ntag';
    tag.textContent = item.category || 'Noticia';
    const fullDate = document.createElement('small');
    fullDate.className = 'news-full-date';
    fullDate.textContent = new Date(item.date || item.createdAt).toLocaleDateString('es-CO', { year: 'numeric', month: 'long', day: 'numeric' });
    nc.appendChild(title);
    nc.appendChild(fullDate);
    if (item.imageUrl) {
        const image = document.createElement('img');
        image.className = 'news-image';
        image.src = item.imageUrl;
        image.alt = item.title;
        image.loading = 'lazy';
        nc.appendChild(image);
    }
    nc.appendChild(summary);
    nc.appendChild(tag);

    if (galleryAdminSession) {
        const actions = document.createElement('div');
        actions.className = 'news-actions';
        const editButton = document.createElement('button');
        editButton.type = 'button';
        editButton.className = 'btn btn-navy news-action';
        editButton.textContent = '✏️ Editar';
        editButton.addEventListener('click', () => editNews(item));
        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'btn btn-navy news-action';
        deleteButton.textContent = '🗑 Eliminar';
        deleteButton.addEventListener('click', async () => {
            if (!window.confirm('¿Eliminar esta noticia?')) return;
            try {
                const response = await fetch(`${API_BASE}/api/news/${encodeURIComponent(item.id)}`, {
                    method: 'DELETE',
                    headers: galleryAuthHeaders(),
                    credentials: 'include'
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.error || 'No se pudo eliminar la noticia.');
                mostrarToast('Noticia eliminada.');
                await refreshNews();
                await loadPublicNews();
            } catch (error) {
                mostrarToast(error.message || 'No se pudo eliminar la noticia.');
            }
        });
        actions.append(editButton, deleteButton);
        nc.appendChild(actions);
    }

    newsItem.appendChild(nd);
    newsItem.appendChild(nc);
    return newsItem;
}

async function editNews(item) {
    const title = window.prompt('Título de la noticia:', item.title);
    if (title === null) return;
    const date = window.prompt('Fecha (AAAA-MM-DD):', item.date);
    if (date === null) return;
    const category = window.prompt('Categoría:', item.category || 'Noticia');
    if (category === null) return;
    const summary = window.prompt('Resumen:', item.summary);
    if (summary === null) return;
    const imageUrl = window.prompt('URL de la imagen (vacío para quitarla):', item.imageUrl || '');
    if (imageUrl === null) return;
    if (!title.trim() || !date.trim() || !summary.trim()) {
        mostrarToast('Completa todos los campos de la noticia.');
        return;
    }
    try {
        const response = await fetch(`${API_BASE}/api/news/${encodeURIComponent(item.id)}`, {
            method: 'PATCH',
            headers: galleryAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ title: title.trim(), date: date.trim(), category: category.trim(), summary: summary.trim(), imageUrl: imageUrl.trim() })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'No se pudo actualizar la noticia.');
        mostrarToast('Noticia actualizada.');
        await refreshNews();
        await loadPublicNews();
    } catch (error) {
        mostrarToast(error.message || 'No se pudo actualizar la noticia.');
    }
}

const SUBMISSION_STATUSES = ['pendiente', 'en proceso', 'atendido'];

function submissionStatusClass(status) {
    const value = SUBMISSION_STATUSES.includes(status) ? status : 'pendiente';
    return 'status-' + value.replace(/\s+/g, '-');
}

function submissionFormatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Fecha no disponible';
    return date.toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' });
}

function submissionField(label, value, linkType) {
    const field = document.createElement('div');
    field.className = 'submission-field';
    const labelElement = document.createElement('span');
    labelElement.className = 'submission-field-label';
    labelElement.textContent = label;
    const valueElement = document.createElement('span');
    valueElement.className = 'submission-field-value';
    const text = value === null || value === undefined || value === '' ? 'No indicado' : String(value);
    if (linkType && text !== 'No indicado') {
        const link = document.createElement('a');
        link.href = linkType === 'email' ? `mailto:${text}` : `tel:${text}`;
        link.textContent = text;
        valueElement.appendChild(link);
    } else {
        valueElement.textContent = text;
    }
    field.append(labelElement, valueElement);
    return field;
}

function createSubmissionCard({ title, status, fields, body, actions }) {
    const card = document.createElement('article');
    card.className = 'submission-card';
    const head = document.createElement('div');
    head.className = 'submission-card-head';
    const heading = document.createElement('h5');
    heading.textContent = title;
    head.appendChild(heading);
    if (status) {
        const normalizedStatus = SUBMISSION_STATUSES.includes(status) ? status : 'pendiente';
        const badge = document.createElement('span');
        badge.className = `submission-status ${submissionStatusClass(normalizedStatus)}`;
        badge.textContent = normalizedStatus;
        head.appendChild(badge);
    }
    card.appendChild(head);
    if (fields?.length) {
        const meta = document.createElement('div');
        meta.className = 'submission-meta';
        meta.append(...fields);
        card.appendChild(meta);
    }
    if (body) {
        const description = document.createElement('p');
        description.className = 'submission-description';
        description.textContent = body;
        card.appendChild(description);
    }
    if (actions?.length) {
        const actionRow = document.createElement('div');
        actionRow.className = 'submission-actions';
        actionRow.append(...actions);
        card.appendChild(actionRow);
    }
    return card;
}

function createSubmissionStatusControl(item, endpoint) {
    const wrapper = document.createElement('div');
    wrapper.className = 'submission-status-control';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Estado de la solicitud');
    for (const status of SUBMISSION_STATUSES) {
        const option = document.createElement('option');
        option.value = status;
        option.textContent = status;
        select.appendChild(option);
    }
    select.value = SUBMISSION_STATUSES.includes(item.status) ? item.status : 'pendiente';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-navy submission-action';
    button.textContent = 'Guardar estado';
    button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            const response = await fetch(`${API_BASE}${endpoint}/${encodeURIComponent(item.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ status: select.value })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || 'No se pudo actualizar el estado.');
            mostrarToast('Estado actualizado.');
            await loadSubmissions();
        } catch (error) {
            mostrarToast(error.message || 'No se pudo actualizar el estado.');
            button.disabled = false;
        }
    });
    wrapper.append(select, button);
    return wrapper;
}

function createSubmissionReplyLink(email, subject) {
    const link = document.createElement('a');
    link.className = 'btn btn-navy submission-action';
    link.href = `mailto:${email}?subject=${encodeURIComponent(subject)}`;
    link.textContent = 'Responder por correo';
    return link;
}

function createSubmissionSection(title, items, render) {
    const section = document.createElement('section');
    section.className = 'submission-group';
    const heading = document.createElement('h4');
    heading.textContent = `${title} (${items.length})`;
    section.appendChild(heading);
    if (items.length === 0) {
        const empty = document.createElement('p');
        empty.textContent = 'Sin registros.';
        section.appendChild(empty);
        return section;
    }
    for (const item of items) section.appendChild(render(item));
    return section;
}

let submissionsData = { requests: [], pqrs: [], messages: [], boletines: [] };

function submissionItemStatus(item) {
    return item.status || item.payment_status || '';
}

function submissionMatchesFilters(item, term, status) {
    if (status && submissionItemStatus(item) !== status) return false;
    if (!term) return true;
    const searchable = [
        item.id, item.status, item.payment_status, item.request_type, item.requested_document,
        item.requester_name, item.sender_name, item.student_name, item.teacher,
        item.requester_email, item.sender_email, item.email,
        item.requester_phone, item.phone, item.subject, item.description, item.message,
        item.student_grade, item.grade, item.bulletin_period, item.school_year
    ].filter(Boolean).join(' ').toLocaleLowerCase('es');
    return searchable.includes(term);
}

function filteredSubmissions() {
    const term = (document.getElementById('submissions-search')?.value || '').trim().toLocaleLowerCase('es');
    const status = document.getElementById('submissions-status-filter')?.value || '';
    const filter = item => submissionMatchesFilters(item, term, status);
    return {
        pqrs: submissionsData.pqrs.filter(filter),
        messages: submissionsData.messages.filter(filter),
        requests: submissionsData.requests.filter(filter),
        boletines: submissionsData.boletines.filter(filter)
    };
}

function renderSubmissions() {
    const list = document.getElementById('submissions-list');
    if (!list) return;
    const result = filteredSubmissions();
    list.replaceChildren();

    list.appendChild(createSubmissionSection('PQRS', result.pqrs, item => createSubmissionCard({
        title: `${item.request_type} · ${item.requester_name}`,
        status: item.status,
        fields: [
            submissionField('Radicado', item.id),
            submissionField('Tipo', item.request_type),
            submissionField('Nombre', item.requester_name),
            submissionField('Correo', item.requester_email, 'email'),
            submissionField('Teléfono', item.requester_phone, 'tel'),
            submissionField('Relación', item.relationship),
            submissionField('Fecha', submissionFormatDate(item.created_at))
        ],
        body: item.description,
        actions: [
            createSubmissionStatusControl(item, '/api/pqrs'),
            createSubmissionReplyLink(item.requester_email, `Respuesta a PQRS ${item.id}`)
        ]
    })));

    list.appendChild(createSubmissionSection('Mensajes de contacto', result.messages, item => createSubmissionCard({
        title: item.subject,
        status: item.status,
        fields: [
            submissionField('Radicado', item.id),
            submissionField('Nombre', item.sender_name),
            submissionField('Correo', item.sender_email, 'email'),
            submissionField('Asunto', item.subject),
            submissionField('Fecha', submissionFormatDate(item.created_at))
        ],
        body: item.message,
        actions: [
            createSubmissionStatusControl(item, '/api/contact'),
            createSubmissionReplyLink(item.sender_email, `Respuesta: ${item.subject}`)
        ]
    })));

    list.appendChild(createSubmissionSection('Documentos', result.requests, item => createSubmissionCard({
        title: `${item.requested_document} · ${item.requester_name}`,
        status: item.payment_status,
        fields: [
            submissionField('Radicado', item.id),
            submissionField('Documento', item.requested_document),
            submissionField('Solicitante', item.requester_name),
            submissionField('Documento de identidad', item.requester_document_type),
            submissionField('Número de documento', item.requester_document_number),
            submissionField('Correo', item.requester_email, 'email'),
            submissionField('Forma de pago', item.payment_method === 'pse' ? 'PSE' : item.payment_method === 'wompi' ? 'Wompi' : 'Transferencia bancaria'),
            submissionField('Comprobante de pago', item.payment_reference || 'No indicado'),
            submissionField('Fecha', submissionFormatDate(item.created_at))
        ]
    })));

    list.appendChild(createSubmissionSection('Boletines', result.boletines, item => createSubmissionCard({
        title: `${item.student_name} · ${item.grade}`,
        fields: [
            submissionField('Radicado', item.id),
            submissionField('Estudiante', item.student_name),
            submissionField('Curso', item.grade),
            submissionField('Período', item.period),
            submissionField('Correo', item.email, 'email'),
            submissionField('Fecha', submissionFormatDate(item.created_at))
        ]
    })));
}

function exportSubmissionsCsv() {
    const result = filteredSubmissions();
    const rows = [['Grupo', 'Radicado', 'Estado', 'Título', 'Nombre', 'Correo', 'Teléfono', 'Fecha', 'Detalle']];
    for (const item of result.pqrs) {
        rows.push(['PQRS', item.id, item.status || '', item.request_type, item.requester_name, item.requester_email, item.requester_phone || '', item.created_at, item.description]);
    }
    for (const item of result.messages) {
        rows.push(['Mensaje de contacto', item.id, item.status || '', item.subject, item.sender_name, item.sender_email, '', item.created_at, item.message]);
    }
    for (const item of result.requests) {
        rows.push(['Documento', item.id, item.payment_status || '', item.requested_document, item.requester_name, item.requester_email, '', item.created_at, item.requester_document_type + ' ' + item.requester_document_number + ' · Comprobante: ' + (item.payment_reference || 'No indicado')]);
    }
    for (const item of result.boletines) {
        rows.push(['Boletín', item.id, '', `${item.student_name} · ${item.grade}`, item.student_name, item.email, item.phone || '', item.created_at, `${item.bulletin_period || item.period || ''} ${item.school_year || ''}`.trim()]);
    }
    const csv = rows.map(row => row.map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `solicitudes-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    mostrarToast('Archivo CSV descargado.');
}

async function loadSubmissions() {
    const list = document.getElementById('submissions-list');
    const login = document.getElementById('submissions-login');
    const toolbar = document.getElementById('submissions-toolbar');
    if (!list || !login) return;
    login.hidden = galleryAdminSession;
    list.hidden = !galleryAdminSession;
    if (toolbar) toolbar.hidden = !galleryAdminSession;
    if (!galleryAdminSession) {
        submissionsData = { requests: [], pqrs: [], messages: [], boletines: [] };
        return;
    }
    try {
        const response = await fetch(API_BASE + '/api/submissions', { credentials: 'include' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) return;
        submissionsData = {
            requests: Array.isArray(result.requests) ? result.requests : [],
            pqrs: Array.isArray(result.pqrs) ? result.pqrs : [],
            messages: Array.isArray(result.messages) ? result.messages : [],
            boletines: Array.isArray(result.boletines) ? result.boletines : []
        };
        renderSubmissions();
    } catch (error) {
        console.warn('No se pudieron cargar las solicitudes.', error);
    }
}

document.getElementById('submissions-search')?.addEventListener('input', renderSubmissions);
document.getElementById('submissions-status-filter')?.addEventListener('change', renderSubmissions);
document.getElementById('submissions-export')?.addEventListener('click', exportSubmissionsCsv);
document.getElementById('submissions-reset')?.addEventListener('click', resetSubmissions);

async function resetSubmissions() {
    if (!window.confirm('¿Reiniciar la bandeja de solicitudes? Se eliminarán todas las solicitudes, mensajes y boletines registrados.')) {
        return;
    }
    const response = await fetch(API_BASE + '/api/submissions', {
        method: 'DELETE',
        headers: galleryAuthHeaders(),
        credentials: 'include'
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        mostrarToast(result.error || 'No se pudo reiniciar la bandeja de solicitudes.');
        return;
    }
    submissionsData = { requests: [], pqrs: [], messages: [], boletines: [] };
    renderSubmissions();
    mostrarToast('Bandeja de solicitudes reiniciada.');
}

async function loadPublicNews() {
    const container = document.getElementById('news-public');
    if (!container) return;
    const empty = document.getElementById('news-public-empty');
    try {
        const response = await fetch(API_BASE + '/api/public/news');
        const result = await response.json().catch(() => ({}));
        if (!response.ok) return;
        container.replaceChildren();
        const list = result.news || [];
        for (const item of list) container.appendChild(createNewsElement(item));
        if (empty) empty.hidden = list.length > 0;
        filterNews();
    } catch (error) {
        container.replaceChildren();
        if (empty) empty.hidden = false;
    }
}

async function refreshNews() {
    const container = document.getElementById('news-published');
    if (!container || !galleryAdminSession) return;
    try {
        const response = await fetch(API_BASE + '/api/news', { headers: galleryAuthHeaders(), credentials: 'include' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) return;
        const newsList = result.news || [];
        container.replaceChildren();
        container.hidden = newsList.length === 0;
        for (const item of newsList) container.appendChild(createNewsElement(item));
        filterNews();
    } catch (error) {
        container.hidden = true;
    }
}

async function publishNews(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const status = document.getElementById('news-publish-status');
    const title = document.getElementById('news-title').value.trim();
    const date = document.getElementById('news-date').value;
    const category = document.getElementById('news-category').value;
    const summary = document.getElementById('news-summary').value.trim();
    const imageUrl = document.getElementById('news-image').value.trim();
    if (!galleryAdminSession) {
        mostrarToast('Ingresa con la contraseña de administrador para publicar noticias.');
        return;
    }
    if (!title || !date || !summary) {
        mostrarToast('Completa los datos de la noticia.');
        return;
    }
    try {
        const response = await fetch(API_BASE + '/api/news', {
            method: 'POST',
            headers: galleryAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ title, date, category, summary, imageUrl })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            mostrarToast(result.error || 'No se pudo publicar la noticia.');
            return;
        }
        if (status) {
            status.textContent = 'Noticia publicada correctamente.';
            status.classList.remove('is-error');
        }
        form.reset();
        await refreshNews();
        await loadPublicNews();
    } catch (error) {
        mostrarToast(error.message || 'No se pudo publicar la noticia.');
    }
}

function gallerySelectCategory(category) {
    if (!GALLERY_CATEGORIES[category]) return;
    galleryActiveCategory = category;
    document.querySelectorAll('.gallery-category').forEach(button => {
        const selected = button.dataset.galleryCategory === category;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
    });
    const select = document.getElementById('gallery-category-select');
    if (select) select.value = category;
    galleryUpdateFileHint();
    refreshGallery();
}

function galleryUpdateFileHint() {
    const select = document.getElementById('gallery-category-select');
    const input = document.getElementById('gallery-files');
    const hint = document.getElementById('gallery-file-hint');
    if (!select || !input || !hint) return;
    const category = GALLERY_CATEGORIES[select.value] ? select.value : 'fotos';
    select.value = category;
    input.accept = GALLERY_CATEGORIES[category].accept;
    const labels = {
        fotos: 'imágenes',
        videos: 'videos',
        documentos: 'documentos'
    };
    hint.textContent = 'Puedes seleccionar varios ' + labels[category] + '. Límite: 25 MB por álbum.';
}

async function galleryHandleUpload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const teacher = document.getElementById('gallery-teacher').value.trim();
    const title = document.getElementById('gallery-album-title').value.trim();
    const category = document.getElementById('gallery-category-select').value;
    const files = Array.from(document.getElementById('gallery-files').files || []);
    const totalBytes = files.reduce((total, file) => total + file.size, 0);

    if (!galleryAdminSession) {
        mostrarToast('Ingresa con la contraseña de administrador para subir álbumes.');
        return;
    }
    if (!teacher || !title) {
        mostrarToast('Escribe tu nombre y el nombre del álbum.');
        return;
    }
    if (!files.length) {
        mostrarToast('Selecciona al menos una imagen para el álbum.');
        return;
    }
    if (files.some(file => !galleryFileIsAllowed(category, file))) {
        mostrarToast('Hay archivos que no corresponden a la categoría elegida.');
        return;
    }
    if (totalBytes > GALLERY_MAX_BYTES) {
        mostrarToast('El tamaño máximo por álbum es 25 MB.');
        return;
    }

    const filePayloads = [];
    try {
        for (const file of files) {
            const base64 = await galleryFileToBase64(file);
            filePayloads.push({ name: file.name, type: file.type || 'image/jpeg', base64 });
        }
        const response = await fetch(API_BASE + '/api/gallery/albums', {
            method: 'POST',
            headers: galleryAuthHeaders(),
            credentials: 'include',
            body: JSON.stringify({ album: { title, teacher, category }, files: filePayloads })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            mostrarToast(result.error || 'No se pudo guardar el álbum.');
            return;
        }
        mostrarToast('Álbum guardado en el servidor institucional.');
        form.reset();
        gallerySelectCategory(category);
        await refreshGallery();
    } catch (error) {
        mostrarToast(error.message || 'No se pudo guardar el álbum.');
    }
}

function initializeGallery() {
    const form = document.getElementById('gallery-upload-form');
    if (!form) return;
    document.querySelectorAll('.gallery-category').forEach(button => {
        button.addEventListener('click', () => gallerySelectCategory(button.dataset.galleryCategory));
    });
    const categorySelect = document.getElementById('gallery-category-select');
    const albumsList = document.getElementById('gallery-albums');
    if (!categorySelect || !albumsList) return;
    const loginForm = document.getElementById('gallery-login-form');
    if (loginForm) loginForm.addEventListener('submit', galleryAdminLogin);
    const logoutButton = document.getElementById('gallery-admin-logout');
    if (logoutButton) logoutButton.addEventListener('click', galleryAdminLogout);
    const newsForm = document.getElementById('news-publish-form');
    if (newsForm) newsForm.addEventListener('submit', publishNews);
    categorySelect.addEventListener('change', () => {
        galleryUpdateFileHint();
        gallerySelectCategory(categorySelect.value);
    });
    form.addEventListener('submit', galleryHandleUpload);
    albumsList.addEventListener('click', async event => {
        const fileButton = event.target.closest('.gallery-file-delete');
        if (fileButton) {
            if (!window.confirm('¿Eliminar este archivo del álbum?')) return;
            try {
                const response = await fetch(`${API_BASE}/api/gallery/albums/${encodeURIComponent(fileButton.dataset.albumId)}/files/${encodeURIComponent(fileButton.dataset.fileName)}`, {
                    method: 'DELETE',
                    headers: galleryAuthHeaders(),
                    credentials: 'include'
                });
                const result = await response.json().catch(() => ({}));
                if (!response.ok) throw new Error(result.error || 'No se pudo eliminar el archivo.');
                mostrarToast('Archivo eliminado del álbum.');
                await refreshGallery();
            } catch (error) {
                mostrarToast(error.message || 'No se pudo eliminar el archivo.');
            }
            return;
        }
        const button = event.target.closest('.gallery-delete');
        if (!button) return;
        if (!window.confirm('¿Eliminar este álbum y sus archivos de este navegador?')) return;
        try {
            await galleryDeleteAlbum(button.dataset.albumId);
            refreshGallery();
            mostrarToast('Álbum eliminado.');
        } catch (error) {
            mostrarToast(error.message || 'No se pudo eliminar el álbum.');
        }
    });
    galleryUpdateFileHint();
    gallerySetAdminVisible();
    refreshGallery();
    (async () => {
        await gallerySyncSession();
        await refreshNews();
    })();
}

// ======================================================
// BUSCADOR DE NOTICIAS
// ======================================================
function filterNews() {
    const input = document.getElementById('news-search-input');
    if (!input) return;
    const term = input.value.trim().toLocaleLowerCase('es');
    const lists = [document.getElementById('news-public'), document.getElementById('news-published')];
    for (const list of lists) {
        if (!list) continue;
        list.querySelectorAll('.news-item').forEach(item => {
            const text = item.textContent.toLocaleLowerCase('es');
            item.hidden = term ? !text.includes(term) : false;
        });
    }
}

document.getElementById('news-search-input')?.addEventListener('input', filterNews);

document.getElementById('footer-year').textContent = String(new Date().getFullYear());

// ======================================================
// WIRING DE EVENTOS (CSP estricta: sin 'unsafe-inline')
// Todos los manejadores se registran desde el script externo.
// ======================================================
document.getElementById('nav-prev')?.addEventListener('click', () => scrollNav(-1));
document.getElementById('nav-next')?.addEventListener('click', () => scrollNav(1));
document.querySelectorAll('.tab-btn').forEach(button => {
    button.addEventListener('click', () => showTab(button.dataset.tab));
});
document.querySelectorAll('[data-open-modal]').forEach(button => {
    button.addEventListener('click', () => openModal());
});
document.querySelectorAll('[data-open-tab]').forEach(button => {
    button.addEventListener('click', () => showTab(button.dataset.openTab));
});
document.getElementById('pqrs-tipo')?.addEventListener('change', event => event.currentTarget.setCustomValidity(''));
document.getElementById('btn-manual-download')?.addEventListener('click', event => descargarManual(event.currentTarget));
const modalOverlayElement = document.getElementById('modal-overlay');
if (modalOverlayElement) modalOverlayElement.addEventListener('click', closeIfBack);
document.querySelector('.modal-close')?.addEventListener('click', closeModal);
document.getElementById('pqrs-form')?.addEventListener('submit', submitPQRS);
document.getElementById('contact-form')?.addEventListener('submit', submitContact);
document.getElementById('radicado-cta')?.addEventListener('click', () => {
    const input = document.getElementById('radicado-input');
    if (!input) return;
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input.focus();
});

// ======================================================
// MODAL DE ACCESO ADMINISTRADOR (página principal)
// ======================================================
function openAdminLoginModal() {
    const modal = document.getElementById('admin-login-modal');
    if (!modal) return;
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    document.getElementById('gallery-admin-password')?.focus();
}
function closeAdminLoginModal() {
    const modal = document.getElementById('admin-login-modal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
}
document.getElementById('hero-admin-login')?.addEventListener('click', openAdminLoginModal);
document.getElementById('hero-admin-logout')?.addEventListener('click', () => {
    closeAdminLoginModal();
    galleryAdminLogout();
    mostrarToast('Sesión de administrador cerrada.');
});
document.getElementById('admin-login-close')?.addEventListener('click', closeAdminLoginModal);
document.getElementById('admin-login-modal')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) closeAdminLoginModal();
});
document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (document.getElementById('admin-login-modal')?.classList.contains('open')) closeAdminLoginModal();
});

window.addEventListener('DOMContentLoaded', () => {
    initializeGallery();
    loadPublicNews();
});
