# DriveMetrics

PWA de telemetria automóvel e caixa negra com os sensores do telemóvel. Vite + React + TypeScript + Tailwind 4, `idb`, `react-leaflet`. Interface em pt-PT, identificadores em inglês.

## Comandos

```bash
npm run dev        # desenvolvimento (sem service worker)
npm run typecheck
npm test           # vitest (257 testes): sensores, análise, simulador, áudio, exportação, controlador, armazenamento, service worker
npm run build      # typecheck + build para dist/ (gera sw.js)
npm run preview    # serve dist/; é aqui que se testa a PWA/offline
node scripts/make-icons.mjs
```

`VITE_CARTO_KEY` (em `.env.local`) ativa as tiles CARTO (Dark Matter à noite, claras de dia); sem ela usa-se OpenStreetMap, invertido e tingido de âmbar à noite. A chave fica visível no bundle.

## Skills do projeto (ler antes de mexer)

- `.claude/skills/sensor-fusion-math`: referenciais, sinais, invariantes (cada um com teste), Kalman, orientação. Antes de tocar em `src/sensors/` ou `src/analysis/`.
- `.claude/skills/automotive-ui-hud`: legibilidade, 60 fps, toque, temas, cores de dados. Antes de tocar em `src/components/` ou `src/export/`.

## Arquitetura

```
device.ts | simulator.ts ── eventos crus ──▶ SensorEngine (engine.ts)
                                             ├ fusion.ts       Kalman, distância, repouso, atitude
                                             ├ calibration.ts  gravidade, frente, confiança
                                             └ filter.ts, geo.ts, vector.ts
SensorEngine ── onSample / onFix / onError ──▶ app/controller.ts ──▶ Recorder · DragTimer · BrakeTimer · StageTimer · TelemetrySynth
components/ ── valores contínuos num rAF partilhado; React só re-renderiza com controller.version ou definições
export/ ── cartão PNG 1600×2400 (sem tiles, para o canvas não ficar "tainted"); layout.ts também serve o mapa
```

- `sensors/` e `analysis/` não usam React, relógio nem APIs do browser (exceto `device.ts`, `wakeLock.ts` e o temporizador do simulador). O tempo vem dos eventos.
- `position.t` é o instante da **medição**; o evento pode chegar atrasado.
- `controller.emit()` só dispara em mudanças discretas. Um valor contínuo novo na UI lê-se em rAF (`components/Live.tsx`, `loop.ts`).
- IndexedDB `drivemetrics` **v2**: `sessions`, `chunks` (`[sessionId, seq]`, 10 Hz), `drags`, `brakes`, `stages`. Alterar o esquema exige nova versão e teste de migração (`tests/upgrade.test.ts`).
- O gravador retém as amostras até ao fix seguinte (máx. 3 s), interpola a posição e só depois grava, em blocos de 2 s (e de imediato quando a app é ocultada). Se a app for terminada, perdem-se os últimos segundos (até ~5 s sem GPS).
- `src/sw.js` é um modelo; o plugin em `vite.config.ts` preenche versão e pré-cache (cada marcador aparece uma só vez).

## Interface

- **Componentes base:** `components/ui.tsx` (`Button`, `IconButton`, `Card`, `Stat`, `StatGrid`, `Select`, `SegmentedControl`, `ListRow`, `EmptyState`, `SegBar`, `Sheet`), `HoldButton.tsx` (manter premido e largar), `confirm.tsx` (`askConfirm`, foco em Cancelar), `Toast.tsx`. Usar estes antes de criar novos. Os ecrãs dividem-se em `components/cockpit/` e `components/history/`.
- **Tokens:** em `src/index.css` (noite e dia) e `components/theme.ts`; `tests/ui-shell.test.ts` verifica que coincidem e o contraste.
- **Formato:** pt-PT com vírgula decimal, pelos auxiliares de `components/format.ts`.
- **Estrutura:** linha de topo com o estado em palavras (`StatusPill`), etiqueta SIM, som, tema e definições; navegação em baixo, ou lateral em paisagem baixa e no PC. O simulador liga-se em **Experimentar sem carro** ou nas definições.
- **Segurança de uso:** gravar sem calibrar pede confirmação; parar exige manter premido; ligar ou desligar o simulador durante uma gravação pede confirmação.

## Modo Cockpit

Separador inicial. Desligado mostra os três passos (sensores, GPS, calibração), sem zeros. Ligado mostra a velocidade fundida, o medidor G (rasto de 2,5 s, picos nos quatro eixos, botão de repor), declive e rolamento, o alinhamento da frente, **Calibrar** e **Iniciar gravação**. Uma falha de sensores mostra um cartão com **Tentar de novo**. O simulador calibra-se sozinho ~1,8 s depois de ligado; com sensores reais a calibração é guardada em `localStorage` e reposta. O ecrã fica ligado (Wake Lock) durante a gravação e os testes armados.

## Áudio sintético

`audio/telemetrySynth.ts`: Web Audio, sem ficheiros, e nunca lança exceções.

- **Destravar:** `unlock()` só num toque (ligar sensores, SIM, armar drag/travagem/troço, botão de som); antes disso não toca.
- **Contagem:** um bip por luz âmbar e um mais agudo e longo no verde.
- **Marcos:** 50 km/h (duas notas) e 100 km/h (três, mais agudas), pela velocidade fundida durante o arranque.
- **Falsa partida:** duas notas graves quando o carro mexe antes do verde.
- **Alertas G:** com o suporte calibrado e ≥ 3 m/s, acima dos limites de força lateral (0,45 g) ou travagem (0,5 g), ajustáveis entre 0,2 e 1 g; quanto maior o excesso, mais agudo e frequente.
- **Silêncio:** o botão do altifalante cala tudo, incluindo o já agendado, e a escolha fica guardada.

## Convenções de sinais

Veículo: X = direita, Y = frente, Z = cima. `gx > 0` curva à direita; `gy > 0` aceleração, `< 0` travagem; `pitch > 0` frente levantada; `roll > 0` lado direito em baixo. O medidor G desenha o vetor aceleração. O iOS inverte o sinal de `accelerationIncludingGravity`; confirma-se pela orientação.

## Matemática

**Filtro de ecrã:** passa-baixo de 1.ª ordem, `α = dt/(RC+dt)`, `RC = 1/(2π·fc)`. O Kalman usa a aceleração não filtrada.

**Kalman** (`fusion.ts`): estado `[v, b]`. Predição `v += (a − b)·dt`; medição `v_gps` aplicada no instante da medição (histórico de 10 s reintegrado; fixes mais antigos são descartados). Sem frente alinhada, sem acelerómetro ou passados 3 s sem fix não se integra: só a incerteza cresce. Outliers rejeitados por inovação (à 3.ª rejeição seguida aceita-se o GPS); um salto de posição reinicia o filtro sem somar distância (o gravador também não a conta).

**ZUPT:** GPS quase a zero, acelerómetro calmo, sem rotação e, logo a seguir a um repouso, leitura próxima da desse repouso (um arranque suave parece "calmo" e o GPS atrasado ainda diz parado).

**Velocidade sem GPS Doppler** (`speed: null`): deriva-se do deslocamento, é uma média e é datada a meio do intervalo. Só se deriva se ambos os fixes tiverem precisão ≤ 30 m; caso contrário repete-se a anterior (`held`), que não entra no filtro nem nos cronómetros de drag e travagem.

**Calibração** (parado, ~1,5 s): `u = g/|g|`; `f0` = projeção horizontal de −Z (ou +Y se deitado); `r0 = f0 × u`; `f = f0·cos ψ + r0·sin ψ`; `r = f × u`.

**Guinada ψ e confiança** (`calibration.ts`): mínimos quadrados 2D (`atan2`) que rodam a aceleração média medida entre dois fixes até à esperada `e = (v·ω, dv/dt)`. Em reta equivale à direção principal das acelerações com o sinal do Δv; as curvas pesam menos (`1/(1+(e_r/1,5)²)`) e a evidência antiga esbate-se. Confiança 0–1 cresce com a evidência e a coerência; "Frente alinhada" a partir de 0,5.

**Inclinação:** atitude por giroscópio, corrigida pela orientação ou pela gravidade em repouso (`Attitude`); retira a gravidade quando `event.acceleration` é null. Nesse caso, sem orientação nem giroscópio, uma rampa lê-se como aceleração.

**Drag:** deteção pela força horizontal total (`> 0,12 g` durante 200 ms; o instante zero recua até `> 0,05 g` e desconta 40 ms do filtro), qualquer que seja a frente. A velocidade dos parciais 0–30/50/80/100 é o integral da aceleração desde o arranque, com escala e viés ajustados retroativamente aos fixes (`analysis/retro.ts`); se o ajuste falhar, interpola-se entre fixes. `done` chega ~2 s depois dos 100 km/h, ou antes se se levantar o pé.

**Travagem 100–0:** só conta se a travagem (`gy < −0,3 g`) começar a 100 km/h ou mais (a velocidade no gatilho conta também o que o acelerómetro mediu desde o último fix, porque sem a frente alinhada a fundida pode vir mais de 1 s atrasada). Largar o travão no primeiro segundo (≥ 200 ms) é um toque: volta a armar em silêncio. Armado, se o carro parar depois de ter passado os 90 km/h, avisa "Travagem não detetada". Uma velocidade derivada de posições só entra (e só marca o resultado) se for de dentro da travagem. Ancorada no instante de paragem, integra o acelerómetro para trás, ajustado aos fixes, e dá tempo e distância desde os 100 km/h.

**Frente da manobra** (`analysis/heading.ts`): em drag e travagem a frente é tirada da própria manobra, sem depender do alinhamento pelo GPS. Parte da direção da aceleração (primeiro 1,5 s do arranque; amostras ainda a travar do primeiro 1 s da travagem) e é afinada por mínimos quadrados, contando que a lateral em curva vale `v·guinada`.

**Resultados pouco fiáveis:** se sobrar mais de 0,12 g de força lateral por explicar (média de 0,5 s) ou tiver havido velocidades derivadas de posições, o resultado fica `approximate`: mostra-se com "≈" e uma mensagem, e não é guardado.

**Troço:** referência reamostrada de uma sessão (pontos a ≥ 5 m, mínimo 200 m); partida a menos de 30 m do início e no mesmo sentido; o relógio conta desde a última leitura parada e sem força horizontal (`≤ 0,05 g`; se há menos de 3 s), tanto na passagem como na referência; uma referência gravada sem calibração fica `lateStart` e a interface avisa que o delta pode errar cerca de 1 s; progresso só para a frente; `delta = decorrido − t_ref(s)`; no fim, tempo final = total da referência + delta. Recupera a passagem depois de uma falha de GPS.

**Score de suavidade** (`analysis/smoothness.ts`): penaliza jerk, tempo acima de 0,3 g e manobras bruscas (> 0,45 g); precisa de 30 s em movimento com o suporte calibrado. Limiares heurísticos, não validados com condutores reais.

## Simulador

Modelo de veículo com perfis `eco`, `hothatch`, `ev` (parâmetros plausíveis, não de um carro específico): potência, tração, arrasto, caixa, transferência de carga, declive, ruído com deriva, vibração, GPS com 300 ms de latência. `sim.truth` dá a verdade para os testes; em testes de precisão, comparar com ela (os intervalos largos ficam para verificações de plausibilidade).

Percurso: troço da N222 (Régua → Folgosa, ~9 km), gerado com OSRM, © contribuidores OpenStreetMap. Altitude: Copernicus DEM GLO-90 via Open-Meteo (CC BY 4.0).

## Precisão: o que está medido

Só em dados sintéticos ou simulados. **Nada foi medido num telemóvel real.**

Os valores são os limites que os testes exigem (não médias):

| Grandeza | Cenário | Limite verificado |
|---|---|---|
| Parciais de drag | sintético, 300 ms de latência, 10 corridas | erro < 0,1 s |
| Parciais de drag | sintético, latências de 100/600/900 ms | erro < 0,15 s |
| Parciais de drag | simulador, 3 perfis, 5 pontos da estrada, com e sem frente alinhada | erro < 0,15 s |
| Travagem 100–0 | sintético, 5/7/9,5 m/s² | distância < 1 m; tempo < 0,1 s |
| Travagem 100–0 | simulador, 3 perfis, 5 pontos, com e sem frente alinhada | distância < 1 m; tempo < 0,05 s |
| 100–0 logo após um drag | simulador, 3 perfis, 16 esperas, com e sem frente alinhada | conclui sempre |
| Partida de troço | simulador, 3 perfis | relógio a < 0,4 s do arranque; delta < 0,7 s |
| Delta de troço | simulador, 3 perfis, referência gravada com e sem frente alinhada | erro < 0,6 s |
| Delta de troço | trajeto sintético de 1000 m, GPS ruidoso | erro < 0,5 s |
| Traçado gravado | simulador | < 8 m da estrada |
| Velocidade fundida | sintético, ruído, vibração e viés | RMS < 0,25 m/s; máx. < 0,8 m/s |

Num telemóvel, a principal incógnita é o carimbo temporal do GPS: um atraso não declarado passa diretamente para os parciais. A ordem dos eixos de `rotationRate` entre iOS e Android também não está confirmada em hardware (o motor tenta detetá-la pela orientação).

## Limitações da plataforma

- Sensores e geolocalização exigem HTTPS (ou localhost).
- No iOS, `requestPermission()` tem de ser chamado diretamente num toque; o áudio só destrava num toque.
- Sem sensores com o ecrã desligado ou em segundo plano (daí o Wake Lock).
- Mover o telemóvel no suporte invalida a calibração.
