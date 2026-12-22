---
name: automotive-ui-hud
description: Diretrizes de design cockpit do DriveMetrics (legibilidade, 60 fps em canvas, toque, temas dia/noite, React sem re-renders). Usar antes de alterar src/components/ ou src/export/.
---

# Cockpit HUD

## Legibilidade ao volante
- O valor principal lê-se num relance: ≥ 15vh em retrato (o delta do Troço é limitado pela largura: `min(15vh,17vw)`) e ≥ 20vh em paisagem baixa (`short:`), `tabular-nums`, sem animação de dígitos.
- Um ecrã, um trabalho. Sem scroll em Cockpit/Drag/Troço, em retrato (375×667) e paisagem (844×390).
- Alvos tácteis ≥ 48×48 px, afastados; feedback em < 100 ms (`active:scale`, `navigator.vibrate` se existir).
- Cor nunca é o único canal: juntar texto, forma ou posição. Uma medição pouco fiável leva "≈" e uma mensagem.

## Temas
- Tokens CSS em `src/index.css`: noite em `@theme` (por omissão), dia em `:root[data-theme="day"]`; nenhum hex nos componentes.
- **day:** fundo claro, texto com contraste ≥ 7:1 (sol direto), incluindo `brake` e `accel`.
- **night:** preto OLED (#000), tinta âmbar/vermelha, sem branco nem azul, sem brilhos grandes.
- O canvas lê a paleta do tema (não tem cores fixas).

## 60 fps
- Telemetria ao vivo desenha-se em `requestAnimationFrame` lendo `controller.engine.state`; nunca passa por `setState`.
- Texto que muda a alta frequência: escrever `textContent` por ref no rAF, só quando muda.
- React re-renderiza apenas em mudanças discretas (fase, modo, tema, gravação) via subscrição com seletor (`useSyncExternalStore`).
- Canvas: ajustar a `devicePixelRatio`; redimensionar com `ResizeObserver`, não a cada frame; camadas estáticas em cache; sem `shadowBlur`; evitar alocações no loop.
- Um só loop rAF partilhado.

## Cores de dados
Travagem vs aceleração = divergente com neutro (não verde/vermelho): vermelho↔azul de dia, vermelho↔amarelo à noite (sem azul). Magnitude = rampa ordenada (um só tom de dia; tons quentes à noite).
