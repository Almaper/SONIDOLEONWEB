# Lumentia AR (sonidoleon.com/ar)

Web de realidad aumentada para el público (sin app). La genera y la controla **Lumentia Mapper X**
(Módulos › AR en los móviles).

- `index.html` + `ar.js`: la experiencia (MindAR + three.js, reloj y cues por MQTT con Lumentia).
- `compilar.html`: convierte la imagen de calibración en `marcador.mind`.
- `shows/<nombre>/`: cada show (lo crea Lumentia con «Exportar paquete web»): `show.json`, imágenes del
  marcador, `marcador.mind` y `modelos/*.glb`.
- Enlace: `https://sonidoleon.com/ar/#s=<show>&k=<clave>` (sin `k`: modo prueba).
- `lib/`: three.js 0.160 (MIT), MindAR 1.2.5 (MIT), mqtt.js (MIT).

Ojo: esta web se regenera desde el repositorio privado (Next). Copia también la carpeta `ar/` allí
(en `public/`) para que no se pierda.

Créditos: el dragón de la demo está basado en «Demon_dragon» de endlessvoidmc (Sketchfab), CC-BY-4.0.
