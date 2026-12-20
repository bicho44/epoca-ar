# Época AR — Turismo Patrimonial con Realidad Aumentada

PWA de turismo histórico que permite pararse frente a edificios emblemáticos de una ciudad y observar su versión de época en **Realidad Aumentada** respetando la perspectiva original, con mapas interactivos, recorridos autoguiados, tours en vivo con guía humano y panel de administración completo.

## Funcionalidades del MVP

- **Cámara AR híbrida con perspectiva 3D**:
  - Combina punto de toma GPS, brújula y giroscopio (`DeviceOrientation`) para proyectar fotografías históricas en perspectiva real al mover el teléfono.
  - Silueta guía arquitectónica, ajuste fino táctil (desplazamiento, escala, rotación y perspectiva X/Y), bloqueo de encuadre, selector de épocas en línea de tiempo y comparación por **Opacidad** o **Cortina Antes/Después**.
  - **Captura de foto recuerdo** combinando cámara en vivo + foto de época en PNG descargable.
- **Calibración dual para administradores**:
  - Desde escritorio: mapa interactivo de doble pin (**Edificio** + **Punto de cámara**) con cálculo automático de azimut y distancia.
  - **Modo Calibrador en campo**: desde el celular parado frente al edificio, encuadrar la foto sobre la cámara y guardar GPS, rumbo, inclinación y perspectiva directo en la base de datos.
- **Mapas gratuitos y recorridos (OpenStreetMap + Leaflet + OSRM)**:
  - Exploración libre (*a su ritmo*) y **Modo Tour paso a paso** con distancias, alertas de proximidad GPS y barra de progreso.
  - **Tour en vivo con guía humano**: sesión en tiempo real con código de 6 caracteres y **código QR**, sincronización de parada/época activa con acceso en 1 toque a AR, pin GPS del guía (activable/desactivable) y avisos breves en pantalla.
  - **Modo offline (PWA)**: Service Worker y botón **Guardar recorrido offline** para cachear fichas y fotos históricas.
- **Control de usuarios y roles (`admin`, `guia`, `usuario`)**:
  - Acceso abierto sin registro obligatorio para turistas; inicio de sesión con Google para guardar favoritos/progreso y operar consolas de Guía y Administración.
  - Panel de administración multi-ciudad precargado con **San Carlos de Bariloche**.

## Desarrollo local

```bash
bun install
bun run build
npm start
```

La aplicación corre en `http://localhost:8080`.
