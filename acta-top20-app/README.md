# ACTA TOP 20 · Marcilla

Servidor Express + frontend de una sola página.

## Datos (importante)
- **Con `DATABASE_URL`** (Postgres, p. ej. Neon gratuito): los datos se conservan siempre, aunque Render duerma, reinicie o despliegue.
- **Sin `DATABASE_URL`**: se usa `data.json`, que en el plan gratuito de Render se borra al reiniciar.

## Variables de entorno (Render → Environment)
- `DATABASE_URL`: cadena de conexión de Postgres.
- `PLANT_PASSWORD`: contraseña compartida (por defecto `marcilla2026`).

## Copia de seguridad
En la barra lateral: "Copia de seguridad" y "Restaurar copia".
