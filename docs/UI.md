# Interfaz de Central

Central es sobre todo listados y se usa durante muchas horas: interfaz compacta en escritorio, alto contraste y controles modernos, y utilizable también desde el móvil. Toda pantalla se construye con los componentes de `src/components/ui/` (importados desde `@/components/ui`). El catálogo vivo está en `/componentes`.

## Fundamentos

- **Escala**: la base es la del navegador (16 px); no fijar `font-size` en `html`. El texto corriente va en `text-base`; `text-sm` para tablas, ayudas y metadatos. No usar `text-xs`.
- **Espacio**: el contenido ocupa el ancho de la ventana hasta 2000 px, con barra lateral fija de 15 rem en escritorio (`lg`). Por debajo, barra superior con logo, campana y botón de menú. Las rejillas suben de columnas en `xl` y `2xl`.
- **Ancho**: ninguna página debe desbordarse a lo ancho desde 360 px. Los puntos de corte miran la ventana, pero la barra lateral quita 240 px: una fila de varios campos suele necesitar `xl`, no `md`.
- **Color**: paleta azul con tokens en `@theme` (`accent`, `accent-strong`, `accent-soft`, `on-accent`, `ok`, `warn`, `bad` y sus fondos `*-soft`, `ink`, `muted`, `line`, `panel`, `ground`) y modo oscuro automático. No escribir colores sueltos; usar los tokens.
- **Controles**: altura de 40 px (`h-10`; `size="sm"`, 32 px) y de 44 px en pantallas táctiles (`pointer-coarse:h-11`), esquinas `rounded-lg`, foco visible con anillo azul.
- **Avisos**: se distinguen por fondo, icono y borde completo. Nunca una franja lateral (`border-l-4` o similar).
- **Iconos**: `lucide-react`. Sin emoticonos en la interfaz.

## Qué componente usar

| Necesidad | Componente | En lugar de |
| --- | --- | --- |
| Formulario de Server Action | `ActionForm` + `SubmitButton` | `<form action>` con `<button>` |
| Confirmar el resultado | toast automático de `ActionForm` (`success="…"`) o `toast` | `alert()` |
| Acción destructiva | `ConfirmAction` (modal) | `confirm()` |
| Lista cerrada de opciones | `Select` (+ `toOptions(LABELS)`) | `<select>` |
| Lista larga o texto libre con sugerencias | `Combobox` (`allowCustom` para texto libre) | `<datalist>`, `<select>` largos |
| Sí/no dentro de un formulario | `Checkbox` | `<input type="checkbox">` |
| Activar/desactivar una opción | `Switch` | `<input type="checkbox">` |
| Ventana encima de la página | `Modal` | `window.open`, páginas sueltas |
| Acciones secundarias de un elemento | `Menu` + `MenuItem` | botones sueltos en fila |
| Ayuda breve | `Tooltip` | atributo `title` |
| Aviso en la página | `Notice` | párrafos con colores |
| Etiqueta de estado | `Pill` | spans con clases |
| Campo con etiqueta | `Field` + `Input` / `Textarea` | `<label>` + `<input>` a mano |
| Cambiar un dato suelto de una ficha | `InlineField` (lápiz, Guardar/Cancelar, Esc; la acción recibe `fields` y `value`) | formularios enteros para editar un campo |
| Lista vacía | `Empty` | párrafos «Sin datos» |
| Buscador y filtros de un listado | `FilterBar` (dentro de `next/form`) | rejillas de columnas a mano |
| Estructura | `PageTitle`, `Card`, `Stat`, `Table`, `Button`, `ButtonLink` | |

Prohibido en `src/app`: `<select>`, `<datalist>`, casillas nativas, `alert()`, `confirm()` y `prompt()`.

## Tablas y tarjetas

`Table` se ve como tabla si cabe en su contenedor y, si no, cada fila pasa a ser una tarjeta «Etiqueta: valor». Depende del ancho del contenedor, no de la ventana (estilos en `src/app/globals.css`).

- Las etiquetas salen de `head` (hasta 12 columnas). Cada fila lleva una celda por columna, sin `colSpan`.
- `titleCol`: columna que encabeza la tarjeta, si no es la primera.
- `actions`: la última columna son botones. Se deduce si su cabecera está vacía.
- `cards`: ancho del cambio a tarjetas (`sm` 30 rem, `md` 52, `lg` 54, `xl` 68). Por defecto depende del número de columnas; súbelo si la tabla necesita más sitio.

## Cómo funcionan con las Server Actions

- Una acción puede devolver `{ error: 'texto' }` para que el toast diga qué falla (en producción Next oculta el mensaje de lo que se lanza).

- `Select` y `Combobox` llevan un input oculto con el `name`, así que el `FormData` y la validación con Zod no cambian. Admiten `required` y vuelven a su valor inicial cuando el formulario se resetea.
- `Checkbox` y `Switch` envían su `value` (por defecto `"true"`) solo si están marcados, igual que la casilla nativa.
- `ActionForm` muestra un toast de éxito con `success` y uno de error genérico si la acción falla; deja pasar las redirecciones de Next.
- Los filtros de listados usan `next/form` con `Select submitOnChange` para aplicar el filtro al elegir.

## Librerías

Radix UI (select, checkbox, switch, dialog, dropdown-menu, popover, tooltip), `cmdk` para el combobox, `sonner` para los toasts y `lucide-react` para los iconos. El estilo es propio, con Tailwind 4.
