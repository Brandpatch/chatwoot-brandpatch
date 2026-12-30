# Desplegar Chatwoot en una EC2

El flujo de `develop` actualiza dev y el de `main` actualiza producción. Ambos
usan el digest publicado por el build de ese commit. Una sola ejecución por
entorno puede desplegar. El host también toma un bloqueo exclusivo.

## Antes del primer despliegue

- Probar primero en dev. Confirmar que el servidor tenga memoria para dos Rails
  y un Sidekiq, espacio para la nueva imagen y conexiones libres en Postgres.
  Revisar `free -h`, `df -h`, `docker stats --no-stream` y `docker system df`.
- Se necesita la instalación existente en `~/chatwoot` con `.env`, proyecto
  Compose `chatwoot`, red y volúmenes actuales, Redis local sin Sentinel,
  Sidekiq en PID 1 y Rails activo. Ubuntu debe tener Python 3, curl, Compose,
  Nginx, certificado válido y sudo sin interacción para el despliegue.
- El sitio `/etc/nginx/sites-enabled/chatwoot` debe enlazar al archivo de
  sites-available. Se espera `proxy_pass http://backend;` y un único upstream
  `backend` con `zone upstreams 64K;`, `server 127.0.0.1:3000;` y
  `keepalive 32;`. Reservar 3001 en loopback. El primer cambio es automático.
  Todos los clientes deben usar el dominio HTTPS.
- Se reutilizan los secretos por entorno `AWS_HOST` y `AWS_SSH_KEY`. La
  imagen se descarga con el token temporal de la propia ejecución (solo
  lectura), que no depende de la cuenta de ninguna persona.
  Para rotar la clave pública SSH del servidor,
  verificar su huella ED25519 por un canal independiente y actualizar
  `send.sh`. Una discrepancia detiene la entrega antes de enviar archivos.
- Revisar la compatibilidad del esquema y de las colas con ambas versiones.
  Añadir columnas en una entrega y retirar las obsoletas después de agotar
  los trabajos y la ventana de reversión. Evitar bloqueos largos. Confirmar
  que exista una copia recuperable antes de migrar.

## Qué sucede durante una entrega

1. El runner sube archivos a `~/chatwoot/releases/<run_id>-<intento>`. Cada
   versión conserva sus propios archivos de marca. El script usa credenciales
   temporales de GHCR y verifica el SHA de la imagen antes de migrar.
   Al inicio comprueba la versión activa por el puerto local y por HTTPS.
   Si una ruta no responde o devuelve un estado de salud fallido, la prueba
   se repite una sola vez tras dos segundos. Si vuelve a fallar o las
   versiones difieren, el despliegue se detiene antes de migrar. Durante
   los 90 segundos de observación, una sola falla activa la reversión.
2. Las migraciones corren en un proceso temporal mientras la versión actual
   atiende tráfico. Solo se crean servicios de aplicación con `--no-deps`.
   El nuevo Rails debe responder a `/api` con HTTP 200, `data_services` y
   `queue_services` en `ok`, y `X-Chatwoot-Release` con el SHA y el intento.
3. Antes de pausar Sidekiq se espera una señal nueva del consumidor activo,
   con todas sus colas. Durante 20 segundos se prefiere que esté libre,
   sin llamadas ni trabajos pendientes en `critical`, `high`, `medium`,
   `default` y `low`. Después se admite tráfico estable con al menos un
   hilo libre, un total pendiente como máximo igual a la concurrencia y
   hasta dos segundos de espera por cola. Se comprueban ambos Rails de nuevo.
4. Sidekiq recibe TSTP. Se espera una señal reciente en Redis con el proceso
   en pausa y cero trabajos activos. Luego arranca el reemplazo. Se comprueba
   su señal y la lista de colas. Durante el relevo los trabajos esperan en
   Redis. Un trabajo que exceda el tiempo de espera puede reintentarse.
5. El script cambia únicamente el puerto del backend mediante un reemplazo
   atómico, ejecuta `nginx -t` y recarga. Comprueba por HTTPS local el
   certificado y la versión en servicio durante al menos 90 segundos.
   El par anterior queda detenido hasta el próximo despliegue. Las conexiones
   largas, incluidos WebSockets, pueden necesitar reconectarse al retirarlo.

### Llamadas y carga del consumidor

Con cada señal nueva, una consulta agregada de solo lectura usa la conexión
Postgres del contenedor (`DATABASE_URL` o `POSTGRES_*`) sin iniciar Rails.
Se aplaza el relevo si alguna llamada de la instalación sigue en `ringing`
con actividad en los últimos 15 minutos o en `in_progress` con actividad
en los últimos 45 segundos. Se prefiere esperar a que terminen también las
llamadas largas, aunque pasados 20 segundos se permite continuar con ellas.
Es una muestra. Puede entrar una llamada después y retrasarse un trabajo
de voz durante el relevo.

Si en 75 segundos no hay una ventana segura o falla la consulta, se cancela
el relevo antes de TSTP. El límite externo de la comprobación es de 90 segundos.
El consumidor actual sigue atendiendo y las migraciones ya aplicadas persisten.
Verificar las líneas `Cutover check` en `operations.log` y reintentar en
un periodo tranquilo. En `rollout.log`, los tiempos desde TSTP hasta el
drenaje, la parada y la señal del reemplazo permiten comparar entregas.
La última señal da una cota superior para la pausa de consumo. La reversión
no espera una ventana de tráfico.

## Comprobar el resultado

```sh
cd ~/chatwoot
grep 'server 127.0.0.1:' /etc/nginx/sites-enabled/chatwoot
docker ps -a --filter label=com.docker.compose.project=chatwoot
host=chat-dev.mybrandpatch.com  # en producción usar chat.mybrandpatch.com
curl -fsSi --resolve "$host:443:127.0.0.1" "https://$host/api"
```

| Puerto | Servicio web | Consumidor |
|---|---|---|
| 3000 | rails | sidekiq |
| 3001 | rails_green | sidekiq_green |

Usar el servicio activo para la consola, por ejemplo
`docker exec -it chatwoot-rails_green-1 bundle exec rails console`.
Evitar `docker compose up` global, `down` y limpiezas globales de Docker.
Conservar los archivos e imágenes de los dos pares. Revisar periódicamente
el uso de disco y retirar solo versiones sin contenedores ni montajes.

## Si falla

- Consultar `rollout.log` y `operations.log` en el directorio de esa entrega.
  El segundo puede contener datos privados. El proceso continúa aunque se
  desconecte SSH. Confirmar que terminó antes de intervenir.
- Antes del cambio de tráfico, Rails sigue en el puerto anterior. Ante una
  falla posterior durante las verificaciones, el script intenta restaurar
  el sitio original y el consumidor anterior. Si no confirma la restauración
  conserva los procesos web para revisión. **Las migraciones persisten**.
- Para revertir una entrega ya terminada, revertir el commit por PR y volver
  a desplegar. Si el host requiere recuperación urgente, tomar el bloqueo con
  `flock -n ~/chatwoot/.rollout.lock bash` y confirmar que se obtuvo la shell.
  Identificar el par previo por SHA e imagen usando `docker inspect`. Restaurar
  `docker update --restart=always <rails-anterior>` y ejecutar
  `docker start <rails-anterior>`. Verificar que
  `docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' <rails-anterior>`
  devuelva `always`. Validar `/api` en su puerto con cabeceras
  `Host: <dominio>` y `X-Forwarded-Proto: https`. La primera versión previa
  puede carecer de la cabecera de entrega.
- En esa shell, detener la admisión de trabajos con
  `docker kill --signal=TSTP <worker-actual>`. Confirmar cero trabajos activos
  con `docker exec -i <worker-actual> bundle exec ruby - drained < deployment/rollout/worker.rb`
  desde el directorio de entrega. Deshabilitar su reinicio con
  `docker update --restart=no` y detenerlo con `docker stop --time 75` antes
  de restaurar `--restart=always` y arrancar el worker anterior. Repetir
  la comprobación con `ready`. Mantener un solo consumidor.
- Restaurar solo el puerto en sites-available. Ejecutar
  `sudo nginx -t && sudo systemctl reload nginx`, verificar por HTTPS y esperar
  al menos 90 segundos antes de deshabilitar el reinicio y detener el Rails
  saliente. Comprobar los dos servicios activos y salir de la shell de bloqueo.

## Pruebas locales

Desde la raíz ejecutar `python3 -B -m unittest discover -s deployment/rollout -v`.
Las pruebas usan Ruby para simular señales, carga de colas y llamadas.
También simulan Docker y fallas de migración, dependencias, identidad,
worker y proxy. Con `nginx` en PATH también prueban dos recargas locales
con una petición en curso. Ninguna prueba necesita acceso al servidor.
