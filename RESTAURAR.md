# Cómo restaurar el proyecto en un PC nuevo

Guía para recuperar el sitio si se pierde el computador. Son dos cosas distintas y **las dos son necesarias**:

| Qué | Dónde está | Qué contiene |
| --- | --- | --- |
| Código del sitio | GitHub: `13alancastro/IE_Lucagasa_Web` | HTML, CSS, JS, servidor, tests |
| Datos reales | ZIP en Google Drive: `respaldo-web-AAAA-MM-DD.zip` | Base de solicitudes/PQRS y fotos de la galería |

El `.env` (contraseña del administrador) **no está en ninguno de los dos** por seguridad. Hay que crearlo a mano; se explica en el paso 4.

---

## 1. Requisitos

- **Node.js 22.13 o superior** (el proyecto usa `node:sqlite`, incluido en Node 22).
  Comprobar con `node --version`.
- Opcional: **Git**, solo si prefieres clonar en vez de descargar el ZIP.

## 2. Traer el código

**Opción A — sin Git (más fácil)**

1. Abre `https://github.com/13alancastro/IE_Lucagasa_Web`
2. Botón verde **Code** → **Download ZIP**
3. Descomprime. Se crea una carpeta como `IE_Lucagasa_Web-main`.

**Opción B — con Git**

```powershell
git clone https://github.com/13alancastro/IE_Lucagasa_Web.git
```

## 3. Traer los datos

1. Entra a Google Drive y descarga `respaldo-web-AAAA-MM-DD.zip`.
2. Descomprímelo: adentro vienen dos carpetas, `data` y `uploads`.
3. Copia esas **dos carpetas completas** dentro de la carpeta del proyecto, al mismo nivel que `server.js` (reemplazando nada, porque el repo no las incluye).

Resultado: la carpeta del proyecto debe quedar así.

```
IE_Lucagasa_Web\
├── data\                  <- del ZIP de Drive
│   ├── document-requests.sqlite
│   └── backups\
├── uploads\               <- del ZIP de Drive
├── .env                   <- lo creas en el paso 4
├── index.html
├── scripts.js
├── style.css
├── server.js
├── package.json
└── test\
```

Si te falta alguna de las dos carpetas el sitio **igual arranca**, pero vacío: sin solicitudes y sin fotos.

## 4. Crear el archivo `.env`

Crea un archivo llamado `.env` en la raíz del proyecto (junto a `server.js`) con este contenido y ajusta lo marcado:

```env
HOST=0.0.0.0
PORT=3000
DATABASE_PATH=./data/document-requests.sqlite
CORS_ORIGIN=http://127.0.0.1:8080,http://localhost:8080,https://lucagasa.edu.co,https://www.lucagasa.edu.co

ADMIN_EMAIL=09castroalan@gmail.com
ADMIN_PASSWORD=pon-aqui-tu-contrasena

FORMSUBMIT_EMAIL=09castroalan@gmail.com
SITE_URL=http://localhost:8080
FORMSUBMIT_TIMEOUT_MS=120000
```

- `ADMIN_PASSWORD`: la contraseña del panel administrativo. Elige una nueva si no la recuerdas.
- `SITE_URL`: `http://localhost:8080` en local; el dominio real cuando esté publicado.
- Las variables `SMTP_*` son opcionales y hoy no se usan para enviar los formularios.

## 5. Arrancar

```powershell
cd ruta\a\IE_Lucagasa_Web
npm install
npm start
```

Debe mostrar:

```
API del sitio disponible en http://localhost:3000
Sitio web disponible en http://localhost:8080
```

- Sitio: `http://localhost:8080`
- API: `http://localhost:3000`
- Salud del servicio: `http://localhost:3000/health`

## 6. Comprobar que quedó bien

1. Abre `http://localhost:8080` (recarga con `Ctrl+F5`).
2. Entra al panel con `ADMIN_PASSWORD` y revisa la pestaña **Solicitudes**: deben aparecer las PQRS y solicitudes anteriores.
3. Revisa la **Galería**: deben verse las fotos que estaban en `uploads\`.
4. Prueba un radicado en el buscador público.

## 7. Si algo falla

| Síntoma | Causa probable |
| --- | --- |
| `EADDRINUSE` en 3000 u 8080 | Ya hay otro proceso usando el puerto. Cierra la otra ventana o cambia `PORT` / `FRONTEND_PORT`. |
| `Cannot find module` al arrancar | Falta `npm install`. |
| El sitio abre pero los formularios fallan | Revisa que la API esté en el puerto 3000 y que `CORS_ORIGIN` incluya `http://localhost:8080`. |
| No aparece ninguna solicitud | `data\document-requests.sqlite` no se copió a la carpeta correcta. |
| No aparecen las fotos | Falta la carpeta `uploads\`. |

## 8. Volver a respaldar en el futuro

Código (cada cambio):

```powershell
git add -A
git commit -m "Describe el cambio"
git push
```

Datos (cada cierto tiempo), esto genera un ZIP nuevo con la fecha del día:

```powershell
$z = "$env:USERPROFILE\Desktop\respaldo-web-$(Get-Date -Format 'yyyy-MM-dd').zip"
Compress-Archive -Path "data","uploads" -DestinationPath $z -Force
```

Después sube ese ZIP a Google Drive.
