# IE Luis Carlos Galán — Sitio web institucional

Sitio web del Instituto Educativo Luis Carlos Galán con registro de solicitudes de documentos, galería de fotos administrable y publicación de noticias.

El proyecto está dividido en **dos servidores independientes** para aislar la API del sitio público y reducir la superficie de ataques: si un atacante satura el frontend, la API sigue viva (y viceversa).

## ✨ Novedades de esta versión

- **Noticias públicas con imagen**: las noticias publicadas por el administrador ahora se muestran a todos los visitantes (antes solo las veía el admin), con fecha legible e imagen opcional.
- **Radicado PQRS consultable**: al enviar se muestra el radicado y hay un buscador público de estado (`pendiente` / `en proceso` / `atendido`). El admin puede cambiar el estado desde el panel.
- **Panel administrativo de solicitudes**: bandeja privada con el detalle completo de documentos, PQRS, mensajes de contacto y boletines. Incluye búsqueda, filtro por estado, respuesta por correo y exportación a CSV.
- **Boletín real**: el botón de demostración se reemplazó por un formulario que envía la solicitud al correo institucional por FormSubmit.
- **Galería rápida**: las imágenes se sirven como archivos binarios con `ETag` y caché, en vez de base64 dentro de JSON.
- **Cookies reforzadas**: `HttpOnly`, `SameSite=Strict`, `Path=/api`, `Priority=High` y `Secure` automático en producción (`COOKIE_SECURE=true`).
- **Backups completos**: además de la base de datos, se copia la carpeta `uploads/`.
- **Pie de página dinámico**: el año se actualiza solo.
- **Clave admin cambiada**: la contraseña local ahora es la configurada en `ADMIN_PASSWORD` (ya no es `1234`).

## 🏗️ Arquitectura

| Servicio | Puerto por defecto | Función |
|---|---|---|
| **API (backend)** | `3000` | Endpoints `/api/*` y `/health`. No sirve archivos estáticos. |
| **Web (frontend)** | `8080` | HTML, CSS, JS, imágenes y manual. No expone la API. |

El frontend llama a la API por el mismo origen (`API_BASE = ''`): el servidor de `:8080` reenvía `/api/*` al backend de `:3000`. En producción ambos procesos pueden estar en máquinas distintas; solo hay que ajustar el proxy o desplegarlos bajo un mismo dominio (`lucagasa.edu.co`).

**Dominio previsto:** `https://lucagasa.edu.co` (canonical, Open Graph, sitemap, robots y CORS ya actualizados).

```
Navegador ──► :8080 (frontend estático)
      │
      └──────► :3000 (API REST) ──► SQLite + SMTP
```

## 🗄️ Base de datos y almacenamiento de imágenes

El proyecto usa **SQLite** para los datos y guarda los archivos de la galería en disco. No hace falta crear otro motor de base de datos.

| Qué se guarda | Dónde |
|---|---|
| Datos del álbum | tabla `gallery_albums` |
| Datos de cada foto, video o documento | tabla `gallery_files` |
| Archivo original | carpeta `uploads/<id-del-álbum>/` |

- Las fotos **no se eliminan al cerrar sesión** ni al reiniciar el servidor. Solo se borran cuando un administrador usa **Eliminar archivo** o **Eliminar álbum**.
- No es recomendable guardar las imágenes como datos binarios (BLOB) dentro de SQLite: la base crecería demasiado y el sitio sería más lento. Lo correcto es guardar el archivo en disco y sus datos en la tabla `gallery_files`.
- En un VPS, las carpetas `data/` y `uploads/` deben estar en un disco persistente y respaldarse. El respaldo automático copia la base de datos y la carpeta `uploads/` dentro de `data/backups/`.
- Al actualizar el código o mover el sitio a otro servidor, conserva y copia tanto `data/` como `uploads/`. No ejecutes limpiezas que borren `uploads/`.

## 📋 Requisitos

- **Node.js >= 22.13.0** (usa `node:sqlite`, módulo experimental incluido en Node 22).
- npm (incluido con Node).
- Opcional: cuenta SMTP para el envío de notificaciones por correo institucional.

## 🚀 Instalación

```bash
git clone https://github.com/13alancastro/IE_Lucagasa_Web.git
cd IE_Lucagasa_Web
npm install
```

Crea un archivo `.env` en la raíz del proyecto con tus valores (ver sección siguiente) y ejecuta:

```bash
npm start
```

- Sitio web: http://localhost:8080
- API: http://localhost:3000
- Health check: http://localhost:3000/health

## ⚙️ Configuración (`.env`)

| Variable | Descripción | Valor por defecto |
|---|---|---|
| `PORT` | Puerto de la API | `3000` |
| `FRONTEND_PORT` | Puerto del sitio estático | `8080` |
| `HOST` | Dirección de escucha | `0.0.0.0` |
| `DATABASE_PATH` | Ruta de la base de datos SQLite | `data/document-requests.sqlite` |
| `ADMIN_EMAIL` | Correo del administrador (destinatario de solicitudes) | — |
| `ADMIN_PASSWORD` | Contraseña del panel administrativo | — |
| `SMTP_HOST` | Servidor SMTP | — |
| `SMTP_PORT` | Puerto SMTP | `587` |
| `SMTP_SECURE` | `true` para SSL (465), `false` para STARTTLS | `false` |
| `SMTP_USER` | Usuario SMTP | — |
| `SMTP_PASS` | Contraseña SMTP | — |
| `MAIL_FROM` | Remitente de los correos | `SMTP_USER` |
| `CORS_ORIGIN` | Origen permitido si web y API están en dominios distintos | — |
| `BACKUP_INTERVAL_HOURS` | Frecuencia del respaldo automático de la BD (horas) | `24` |
| `BACKUP_KEEP` | Cantidad de respaldos a conservar | `7` |
| `FORMSUBMIT_EMAIL` | Correo destino de los formularios vía FormSubmit | — |
| `SITE_URL` | Dirección pública del sitio (se envía a FormSubmit como origen) | `http://localhost:8080` |
| `FORMSUBMIT_TIMEOUT_MS` | Tiempo máximo de espera de FormSubmit por envío | `90000` |
| `COOKIE_SECURE` | Añade `Secure` a la cookie admin (útil con HTTPS) | `true` en producción |

> ⚠️ **Importante:** cambia `ADMIN_PASSWORD` por una contraseña fuerte antes de desplegar. Sin `SMTP_*` configurado, las solicitudes se guardan en la BD pero no se envían correos (el sistema lo advierte al arrancar).

## 🔑 Panel administrativo

El mismo usuario administrador (`ADMIN_EMAIL` / `ADMIN_PASSWORD`) da acceso a tres paneles:

- **Galería**: subir álbumes de fotos por categoría.
- **Noticias**: publicar noticias (título, fecha, categoría, resumen).
- **Solicitudes**: leer, buscar, filtrar, responder y exportar PQRS, mensajes y solicitudes.

Tras iniciar sesión, el servidor emite una cookie `HttpOnly` (`admin_token`, vigente 8 horas). El token **no se guarda en `sessionStorage` ni es accesible desde JavaScript**. Para cerrar sesión se llama a `POST /api/gallery/logout`, que revoca el token y limpia la cookie.

### Cómo administrar PQRS y mensajes recibidos

1. Entra con la contraseña de administrador desde el botón **Login** de la página principal.
2. Abre la pestaña **Solicitudes**.
3. Usa la barra superior para **buscar** por nombre, correo, radicado o texto, y para **filtrar por estado** (`pendiente`, `en proceso`, `atendido`).
4. Cada tarjeta muestra el detalle completo: radicado, datos de contacto, fecha y el mensaje o descripción.
5. Cambia el estado con el selector y pulsa **Guardar estado**. Quien consultó el radicado verá el nuevo estado.
6. Pulsa **Responder por correo** para abrir el cliente de correo con el destinatario y el asunto ya listos.
7. Pulsa **Descargar CSV** para exportar lo que esté filtrado y abrirlo en Excel.

Las PQRS y los mensajes de contacto se guardan en SQLite (`pqrs_requests` y `contact_messages`) y también se envían al correo institucional cuando FormSubmit o SMTP están configurados.

## 🖼️ Cómo subir fotos a la galería (instrucciones para docentes)

1. Abre la web en **http://localhost:8080** (o el dominio publicado).
2. En el menú superior haz clic en **🖼️ Galería**.
3. En la sección **"Crea un álbum"** aparece el recuadro **🔐 Panel privado de subida**.
4. Escribe la **contraseña de administrador** — es el valor de `ADMIN_PASSWORD` en el archivo `.env` del servidor (por defecto en el ejemplo: `CambiaEstaClaveAdmin2026`, **cámbiala antes de usar**). El usuario es el correo configurado en `ADMIN_EMAIL`, pero en el formulario solo se pide la contraseña.
5. Haz clic en **"Ingresar al panel"**. Si es correcto, el recuadro de login desaparece y se muestra el **panel de subida** (y también el panel de noticias).
6. Completa:
   - **Nombre del docente** y **nombre del álbum**.
   - **Categoría**: Fotos / Videos / Documentos.
   - **Archivos**: selecciona una o varias imágenes (máx. 25 MB por álbum y hasta 10 archivos).
7. Haz clic en **"＋ Crear álbum y guardar"**. Las fotos se guardan en el servidor y aparecen en la galería de esa categoría.
8. Para salir, haz clic en **"Salir del panel"**. Esto revoca la sesión (cookie `HttpOnly`).

> La misma sesión de administrador sirve para publicar noticias en la pestaña **📰 Noticias y Eventos**.

### Gestionar álbumes y noticias (panel admin)

Con la sesión iniciada, cada álbum de la galería muestra los botones:

- **✏️ Cambiar nombre** → modifica el título del álbum.
- **＋ Agregar fotos** → selecciona más archivos y los agrega al álbum (respeta el límite de 10 archivos y el tipo de la categoría).
- **✕ Eliminar archivo** → borra una foto/video/documento individual del álbum.

En **📰 Noticias y Eventos**, cada noticia publicada muestra:

- **✏️ Editar** → modifica título, fecha, categoría y resumen.
- **🗑 Eliminar** → quita la noticia del sitio.

Todas estas operaciones requieren la cookie de administrador y están protegidas en el servidor.

## 📡 Endpoints de la API

| Método | Ruta | Descripción | Auth |
|---|---|---|---|
| `GET` | `/health` | Estado del servicio | No |
| `GET` | `/api/payment-config` | Enlaces de pago Wompi/PSE por documento | No |
| `GET` | `/api/captcha` | Genera el CAPTCHA de la solicitud | No |
| `POST` | `/api/document-requests` | Registra una solicitud de documento | No |
| `POST` | `/api/gallery/auth` | Inicia sesión de administrador | No |
| `POST` | `/api/gallery/logout` | Cierra sesión y revoca el token | Cookie |
| `GET` | `/api/gallery/albums` | Lista álbumes por categoría | Cookie |
| `POST` | `/api/gallery/albums` | Publica un álbum con fotos | Cookie |
| `GET` | `/api/gallery/albums/:id/files/:name` | Sirve una foto del álbum | Cookie |
| `GET` | `/api/news` | Lista noticias | Cookie |
| `POST` | `/api/news` | Publica una noticia | Cookie |

**Documentos permitidos:** la solicitud se hace a nombre de quien recibirá el documento, con **Registro Civil**, **Tarjeta de Identidad** o **Cédula de Ciudadanía**. El solicitante adulto puede identificarse con **Cédula de Ciudadanía** o **Cédula de Extranjería**.

### 💳 Tarifas y forma de pago

| Documento | Valor |
|---|---|
| Certificado Académico | $6.000 |
| Boletín de Notas | $6.000 |
| Diploma | $50.000 |

El pago se realiza en línea con **Wompi** o **PSE**. Los enlaces de la pasarela se configuran en el archivo `.env`:

```ini
# Enlaces Wompi por documento (obligatorios para redirigir al pago)
WOMPI_LINK_CERTIFICADO=https://checkout.wompi.co/l/xxxxxxxx
WOMPI_LINK_BOLETIN=https://checkout.wompi.co/l/xxxxxxxx
WOMPI_LINK_DIPLOMA=https://checkout.wompi.co/l/xxxxxxxx

# Enlaces PSE por documento (opcionales; si no se definen, se usa el enlace Wompi)
WOMPI_PSE_LINK_CERTIFICADO=
WOMPI_PSE_LINK_BOLETIN=
WOMPI_PSE_LINK_DIPLOMA=
```

El frontend consulta `GET /api/payment-config` para obtener estos enlaces. Si un enlace aún no está configurado, la solicitud se registra igualmente y se muestra el radicado con un aviso para completar el pago con la institución.

### 📧 Envío de la solicitud al correo institucional

El servidor envía los datos por **FormSubmit** usando su API AJAX (`POST` a `https://formsubmit.co/ajax/<correo>` con cuerpo JSON). FormSubmit tarda entre 30 y 60 segundos en responder y confirmar la entrega, por eso el servidor espera hasta `FORMSUBMIT_TIMEOUT_MS` (90 segundos por defecto) antes de dar por fallido el envío.

```ini
FORMSUBMIT_EMAIL=09castroalan@gmail.com
SITE_URL=http://localhost:8080
```

> `SITE_URL` debe coincidir con la dirección desde la que se usa el sitio (`http://localhost:8080` en local o `https://lucagasa.edu.co` en producción). FormSubmit usa ese dato para validar el origen del envío.

> La **primera vez**, FormSubmit responde: *"This form needs Activation. We've sent you an email containing an 'Activate Form' link"*. Debes abrir ese correo en `09castroalan@gmail.com` (revisa también Spam) y hacer clic en **Activate Form**. Hasta entonces, los formularios se guardan en la base de datos pero el correo no se entrega.

Los cuatro formularios (**Solicitud de documentos**, **Boletín**, **PQRS** y **Déjanos un mensaje**) usan este mismo envío por FormSubmit. El correo se envía como tabla e incluye **todos los campos del formulario**: radicado, datos de contacto, documento solicitado, curso, período, medio de pago, mensaje o descripción y fecha de recepción.

Si no usas FormSubmit, el servidor usa SMTP (`SMTP_*`) como alternativa.

El formulario de solicitud tiene **3 pasos**:

1. **Documento requerido** (Certificado Académico $6.000, Boletín de Notas $6.000 o Diploma $50.000) y tarifas. Se elige el medio de pago en línea: **Wompi** o **PSE**.
2. **Datos de quien recibe el documento**: nombre completo, tipo de documento (Registro Civil, Tarjeta de Identidad o Cédula de Ciudadanía), número de documento, curso (Preescolar, Primero a Once o Aceleración del Aprendizaje), correo electrónico y teléfono móvil. Si el documento es **Boletín de Notas**, también se exige el **período** (Primer, Segundo, Tercer o Cuarto período).
3. **Pago en línea**: se elige **Wompi** o **PSE**, se resuelve el **CAPTCHA**, se autoriza el tratamiento de datos y se envía la solicitud. Al registrarse, el sitio redirige al enlace de la pasarela configurado.

Al enviar correctamente se muestra el **radicado** y, cuando el enlace está configurado, se abre la pasarela de pago. El correo institucional recibe todos los datos para gestionar el documento.

El formulario exige un **CAPTCHA** generado por el servidor (`GET /api/captcha`, imagen SVG, válido 5 minutos y de un solo uso) y valida el número de documento: solo dígitos, entre 6 y 12.

## 🛡️ Seguridad

- Cabeceras: CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `COOP`.
- **CSP estricta sin `'unsafe-inline'`**: `script-src 'self' 'sha256-…'` (hash para el JSON-LD) y `style-src 'self' https://fonts.googleapis.com`. Los manejadores de eventos se registran desde `scripts.js` y los estilos desde `style.css`; no se usan atributos inline (`onclick`, `style="..."`) ni bloques `<style>`.
- Cookie de sesión `HttpOnly` + `SameSite=Strict` (inmune a XSS para robo de token).
- Rate limiting en login y envío de solicitudes; protección contra fuerza bruta.
- Validación estricta de tipos, correo y tamaño de cuerpo.
- Honeypot para bots.
- Protección contra *path traversal* en archivos estáticos.
- Contraseñas comparadas con `timingSafeEqual` (SHA-256).
- Límites de tamaño y cantidad de archivos por álbum.
- Respaldo automático de SQLite (`data/backups/`, conserva las últimas 7 copias).
- Apagado limpio (`SIGTERM`/`SIGINT`) para cerrar la base de datos sin corrupción.
- CORS opcional mediante `CORS_ORIGIN` para despliegues en dominios separados.
- **Protección contra inyección de código**: se rechazan etiquetas HTML (`<script>`, `<img onerror=...>`), esquemas `javascript:`/`data:text/html` y manejadores `on...=` en todos los campos de texto (solicitudes, álbumes, archivos y noticias). El frontend muestra el contenido con `textContent`, nunca con `innerHTML` de datos del usuario.

## ✨ Mejoras de experiencia incluidas

- Formulario de solicitudes en **3 pasos** con barra de progreso, validación por campo y número de **radicado**.
- **Buscador de noticias** por título o categoría.
- **PWA instalable** (manifest + service worker que solo cachea estáticos, nunca la API).
- SEO: metadatos, Open Graph, JSON-LD, `robots.txt` y `sitemap.xml`.
- Accesibilidad: skip link, navegación por teclado, `prefers-reduced-motion` y foco visible.
- Enlaces institucionales y descargas centralizadas en la pestaña de contacto.

## 🧪 Pruebas

```bash
npm test
npm audit
```

La suite (`test/server.test.js`) cubre 17 casos: sirvido de página, path traversal, consentimiento, validaciones, honeypot, SMTP, cabeceras de seguridad, métodos HTTP, content-type, cuerpo sobredimensionado, rate limiting, autenticación de galería y noticias, fuerza bruta y logout.

## 🌐 Despliegue sugerido

- **Frontend**: nginx en los puertos 80/443 sirviendo el estático.
- **Backend**: Node en el puerto 3000 (proceso independiente, detrás de un reverse proxy o firewall).
- Usar HTTPS (certificado TLS) y ajustar `API_BASE` al dominio público del backend.
- Si el frontend y la API están en dominios distintos, configurar CORS en la API y `credentials: 'include'` en el frontend.

## 📄 Licencia

Uso institucional — Instituto Educativo Luis Carlos Galán.
