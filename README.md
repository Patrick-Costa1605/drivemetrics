# DriveMetrics

Telemetria automóvel e caixa negra com os sensores do telemóvel: uma PWA feita com Vite, React e TypeScript.

> Os valores de precisão indicados neste documento vêm de dados sintéticos ou simulados. **Nada foi medido num telemóvel real nem num carro.**

<p align="center">
  <img src="docs/screenshots/cockpit-noite.png" alt="Cockpit no tema de noite" width="240">
  &nbsp;
  <img src="docs/screenshots/cockpit-dia.png" alt="Cockpit no tema de dia" width="240">
</p>
<p align="center"><em>Cockpit, de noite e de dia (simulador)</em></p>

## Visão Geral

O DriveMetrics transforma um telemóvel preso no suporte do carro num painel de telemetria: mostra a velocidade e as forças G ao vivo, cronometra arranques e travagens, compara passagens num mesmo troço e guarda as viagens para análise posterior.

Não tem servidor próprio nem contas: as viagens e os resultados ficam no próprio dispositivo (IndexedDB). O único tráfego externo previsto em utilização é o descarregamento das imagens do mapa.

Inclui um **Modo Simulador**, com um modelo físico de um automóvel num troço real da N222, junto ao Douro (Peso da Régua), para experimentar toda a aplicação num computador, sem carro nem sensores.

## Funcionalidades Principais

**Cockpit**
- Primeiro arranque guiado em três passos (sensores, GPS, calibração).
- Velocidade, medidor de forças G com rasto e picos, inclinação (declive e rolamento).
- Calibração do suporte com o carro parado e alinhamento automático da frente durante a condução.
- Gravação da viagem (para-se mantendo o botão premido), temas de dia e de noite, alertas sonoros de força lateral e de travagem (limites ajustáveis).

**Drag e travagem** (apenas em circuito fechado)
- Árvore de luzes com tempo de reação e deteção de falsa partida.
- Parciais 0–30, 0–50, 0–80 e 0–100 km/h, comparados com a melhor marca.
- Travagem 100–0 km/h: tempo e distância.
- Uma medição pouco fiável é assinalada com "≈" e não é guardada.
- Sinais sonoros na contagem, aos 50 e aos 100 km/h e na falsa partida.

**Troço**
- Usa uma viagem gravada como referência e mostra o delta e o progresso ao vivo.

**Histórico**
- Viagens com miniatura do percurso, e melhores marcas dos testes.
- Score de suavidade explicado pelas suas penalizações, mapa colorido por pedais, velocidade ou força G, e gráficos sincronizados com a posição do carro.
- Exportação de um cartão de telemetria em PNG (1600×2400), para partilhar ou descarregar.

**PWA**
- Instalável no ecrã principal; a aplicação funciona offline depois da primeira visita (no build de produção). As zonas do mapa já vistas ficam em cache.
- Mantém o ecrã ligado durante a gravação e os testes, quando o browser o permite.

<p align="center">
  <img src="docs/screenshots/drag.png" alt="Modo Drag" width="240">
  &nbsp;
  <img src="docs/screenshots/historico-mapa.png" alt="Histórico com mapa do percurso" width="240">
</p>
<p align="center"><em>Modo Drag e histórico com mapa (simulador)</em></p>

## Arquitetura & Fusão de Sensores

```
Sensores do telemóvel | Simulador
          │  eventos crus (movimento, orientação, GPS)
          ▼
     SensorEngine ── calibração, atitude, filtro de Kalman
          │
          ▼
     Controlador ──▶ gravador · cronómetros · troço · áudio
          │
          ▼
     Interface React + canvas · histórico (IndexedDB) · cartão PNG
```

O GPS é fiável a longo prazo mas lento (cerca de uma medição por segundo, entregue com atraso); o acelerómetro é rápido mas acumula erro. A fusão combina os dois:

- **Referencial do carro.** A gravidade, medida com o carro parado, fixa a vertical. A direção da frente é estimada comparando as acelerações medidas com as que o GPS implica, com um indicador de confiança.
- **Filtro de Kalman** sobre a velocidade e o viés do acelerómetro. Cada medição do GPS é aplicada no instante em que foi feita, e não quando chega: o filtro recua, corrige e volta a integrar. Rejeita valores isolados absurdos e reconhece quando o carro está parado.
- **Inclinação.** O giroscópio e a orientação do dispositivo separam a gravidade da aceleração, para que uma rampa não pareça um arranque.
- **Drag e travagem.** A frente do carro é tirada da própria manobra, e o integral do acelerómetro é reajustado às medições de GPS que chegam depois.

A lógica de sensores e de análise não depende do React, o que permite testá-la em Node. A interface atualiza os valores ao vivo num único `requestAnimationFrame`, sem re-renderizar o React a cada amostra.

Detalhes técnicos em [CLAUDE.md](CLAUDE.md).

## Como Correr Localmente

Requer Node.js 22.12 ou superior (na linha 22), ou 24 ou superior.

```bash
npm install
npm run dev
```

No computador, abre o endereço indicado pelo Vite e carrega em **Experimentar sem carro** (o simulador também se liga nas Definições). O simulador calibra-se sozinho; para veres o histórico, inicia e para uma gravação no Cockpit.

**No telemóvel** os sensores exigem HTTPS. Num GitHub Codespace, corre `npm run build && npm run preview`, abre no telemóvel o endereço da porta 4173 (separador *Ports*) e usa "Adicionar ao ecrã principal".

**No carro:** prende o telemóvel num suporte firme, liga os sensores, carrega em **Calibrar** com o carro parado e conduz até o alinhamento passar os 50 %. Se moveres o suporte, calibra de novo. Não mexas no telemóvel enquanto conduzes.

**Mapa (opcional):** sem configuração usa-se o OpenStreetMap. Para as tiles da CARTO, copia `.env.example` para `.env.local` e preenche `VITE_CARTO_KEY`. A chave fica visível no bundle publicado, por isso restringe-a ao teu domínio.

## Testes

```bash
npm test            # 257 testes (Vitest)
npm run typecheck
```

Os testes cobrem a fusão de sensores com várias montagens do telemóvel, a calibração, o simulador, o drag, a travagem, o troço, o score, o armazenamento e a migração da base de dados, o controlador, o áudio, a exportação, o service worker e um percurso completo no simulador.

Alguns dos limites que os testes exigem, **todos em dados sintéticos ou simulados**:

| Grandeza | Cenário | Limite |
|---|---|---|
| Parciais de drag | sintético, GPS com 300 ms de atraso | erro < 0,1 s |
| Parciais de drag | simulador, 3 perfis, vários pontos da estrada | erro < 0,15 s |
| Travagem 100–0 | simulador, 3 perfis, vários pontos da estrada | distância < 1 m; tempo < 0,05 s |
| Partida de troço | simulador, 3 perfis | relógio a < 0,4 s do arranque |
| Delta de troço | trajeto sintético de 1000 m | erro < 0,5 s |
| Delta de troço | simulador, referência gravada com e sem frente alinhada | erro < 0,6 s |
| Traçado gravado | simulador | < 8 m da estrada |

## Limitações Conhecidas

- **Nada foi validado num telemóvel.** A precisão em hardware real é desconhecida. A principal incógnita é o carimbo temporal do GPS: um atraso não declarado passa diretamente para os tempos medidos. A ordem dos eixos do giroscópio entre iOS e Android também não está confirmada.
- **GPS sem velocidade.** Alguns dispositivos não a fornecem; é então deduzida das posições, com bastante menos rigor. Arranques e travagens medidos assim aparecem com "≈" e não são guardados. Com posições de precisão pior que 30 m não se deduz velocidade.
- **Medições pouco fiáveis.** Uma força lateral que a curva não explica (por exemplo, sem giroscópio) marca o arranque ou a travagem com "≈", e o resultado perde-se ao sair.
- **Troço.** O relógio pode começar algumas décimas depois do arranque real; o resultado depende do GPS e não é assinalado com "≈". Uma referência gravada sem calibrar o suporte pode desviar o delta em cerca de 1 s (a aplicação avisa).
- Os tempos e distâncias são indicativos; não substituem equipamento de medição dedicado.
- O browser não dá acesso aos sensores com o ecrã desligado ou a aplicação em segundo plano.
- Mover o telemóvel no suporte invalida a calibração.
- Sem giroscópio nem orientação, num dispositivo que não separe a gravidade, uma rampa lê-se como aceleração.
- O score de suavidade usa limiares heurísticos, não validados com condutores.
- Se a aplicação for terminada a meio de uma gravação, perdem-se os últimos segundos.
- Os dados existem apenas no browser: limpar os dados do site apaga o histórico, e não há sincronização.
- O mapa precisa de rede para zonas ainda não vistas.
- O simulador usa perfis de veículo plausíveis, que não correspondem a um carro específico.

## Fontes de Dados

- Mapa e percurso do simulador: © contribuidores do [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL).
- Percurso do simulador gerado com [OSRM](https://project-osrm.org).
- Altitude: Copernicus DEM GLO-90, obtido através da [Open-Meteo](https://open-meteo.com) (CC BY 4.0).
- Tiles alternativas: [CARTO](https://carto.com/attributions).

## Licença

[MIT](LICENSE). Os dados de mapa e de altitude mantêm as licenças indicadas em Fontes de Dados.
