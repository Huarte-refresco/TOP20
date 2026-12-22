# ACTA TOP 20 · Marcilla

Servidor Express + frontend de una sola página. Datos en `data.json` (clave-valor).

- Contraseña compartida: variable `PLANT_PASSWORD` en Render (por defecto `marcilla2026`).
- Arranque: `npm install` y `npm start`.
- Copia de seguridad: en la barra lateral, "Copia de seguridad" / "Restaurar copia".
  En el plan gratuito de Render el disco se borra al redesplegar: descarga una copia ANTES de cada "Deploy".
- Para que los datos persistan siempre: plan de pago con Persistent Disk y `DB_PATH=/data/data.json`.
