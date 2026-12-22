---
name: sensor-fusion-math
description: Regras e invariantes matemáticos da fusão GPS + acelerómetro + giroscópio do DriveMetrics. Usar antes de alterar src/sensors/ ou src/analysis/.
---

# Fusão de sensores

## Referenciais (nunca misturar)
- **Dispositivo (d):** eixos W3C do telemóvel. +X direita do ecrã, +Y topo, +Z sai do ecrã.
- **Veículo (v):** X direita, Y frente, Z cima. Mão direita: `right = forward × up`.
- **GPS:** rumo em graus no sentido horário a partir do norte; guinada positiva = curva à direita.

## Sinais
`gx > 0` curva à direita; `gy > 0` aceleração; `pitch > 0` frente levantada; `roll > 0` lado direito em baixo.
Em repouso, `accelerationIncludingGravity` (W3C) aponta para CIMA; o iOS pode invertê-la.

## Invariantes (cada um tem de ter um teste)
1. A base é ortonormal e direita: `|r|=|f|=|u|=1`, produtos internos 0, `r = f × u`.
2. Rodar o telemóvel (qualquer montagem) não muda a aceleração no veículo.
3. Parado: |g_xy| < 0,05 g e a velocidade fundida é 0, mesmo com vibração.
4. Numa rampa a velocidade constante, `gy ≈ 0` (a gravidade não é aceleração).
5. A velocidade fundida nunca é negativa e não diverge sem GPS: a incerteza cresce e, passados 3 s sem fix, deixa de se integrar.
6. O tempo vem sempre dos eventos. Nada de `Date.now()` no motor, no filtro nem na análise (o teste cobre o motor; na análise confirma-se em revisão).

## Kalman (velocidade)
Estado `[v, b]` (velocidade, viés do acelerómetro). Predição a cada amostra: `v += (a − b)·dt`.
Medição a cada fix: `v_gps`, com `t` = instante da MEDIÇÃO, que pode chegar atrasada: corrigir no passado (histórico) e voltar a integrar.
- Q e R escritos com unidades; covariância mantida simétrica e positiva.
- Rejeitar outliers por inovação normalizada, mas voltar a aceitar após rejeições seguidas.
- ZUPT: parado confirmado por GPS, acelerómetro e giroscópio, e leitura próxima do último repouso ⇒ `v = 0` e reestimar o viés.
- Sem velocidade do GPS: derivar só com os dois fixes a ≤ 30 m de precisão e datar a média a meio do intervalo; uma velocidade repetida não é uma medição.
- A predição usa a aceleração NÃO filtrada (o passa-baixo introduz atraso); o filtro é para o ecrã.

## Orientação
- Vertical: a calibração fixa-a com a média de 1,5 s parado. Ao vivo, `Attitude` propaga-a com o giroscópio e corrige-a pela orientação do SO ou, em repouso, pela gravidade (média exponencial atualizada só parado). Com `event.acceleration`, usa-se diretamente a aceleração linear.
- Frente: mínimos quadrados 2D entre a aceleração horizontal medida e a esperada pelo GPS `(v·ω, dv/dt)`; em reta equivale à direção principal com o sinal do Δv.
- Confiança 0–1: cresce com a quantidade de evidência e a concordância dela; nunca 1 só com um arranque fraco.

## Drag e travagem
- O arranque deteta-se pela força horizontal total; a frente sai da própria manobra (`analysis/heading.ts`), não do alinhamento pelo GPS.
- Resultado que não é de fiar (lateral por explicar, velocidade derivada de posições): mostrar com "≈" e não guardar.

## Honestidade
Precisão medida no simulador não é precisão em hardware. Não documentar números que nenhum teste verifique.
