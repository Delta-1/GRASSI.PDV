# Impressão e paginação

O fechamento de caixa e os recibos permitem escolher Carta, A4 ou Ofício/Legal,
na vertical ou horizontal. A escolha é lembrada por dispositivo. No editor de
documentos, o formato faz parte do modelo salvo. Os formatos térmicos e de
etiqueta continuam disponíveis nos modelos que já os ofereciam.

Carta mede 215,9 × 279,4 mm; Legal mede 215,9 × 355,6 mm. A opção Legal não
representa outros comprimentos de papel comercializados como Ofício.

## Regras para manter nos próximos documentos

- Carregar `print-layout.js` antes do editor de documentos em todas as entradas.
- Usar uma classe `format-*` suportada em cada `.document-sheet`.
- Definir o tamanho em `@page` pelo formato escolhido, com margens por página.
- Na impressão, remover altura mínima de folha, alturas máximas, rolagem,
  transformações e larguras fixas dos contêineres e do documento.
- Permitir a divisão das tabelas entre folhas; manter cada linha junta e repetir
  o `thead`. Totais de `tfoot` aparecem somente ao final.
- Preservar blocos curtos de resumo, identificação, assinatura e rodapé.
- Não tornar uma tabela ou seção inteira indivisível: pode ser maior que uma folha.
- Evitar converter relatórios extensos em uma imagem única recortada por página.
- Carregar as mesmas regras no PWA, Windows e Android. O Android prepara as
  regras antes de chamar o serviço nativo de impressão.

Na janela da impressora, escolher o mesmo papel e escala 100%. O driver pode
substituir tamanho e margens solicitados pelo documento. Conteúdo de uma única
linha maior que a área de uma folha precisará ser dividido pelo motor de impressão.

## Validação desta alteração

`npm test`: 55 testes passaram, incluindo seleção, persistência e preparação de
Carta/A4/Legal nas duas orientações, formatos térmicos e etiqueta. `npm run
native:prepare` também passou. A prévia no navegador carregou 100 transações
sintéticas e alternou entre Carta e A4 horizontal. A impressora física e o
resultado paginado do driver de Marcos ainda precisam de validação no equipamento.
