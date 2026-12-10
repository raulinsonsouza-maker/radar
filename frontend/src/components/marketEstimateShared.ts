export type EstimateResult = {
  total_ativas: number
  com_telefone: number
  com_email: number
  abertas_12m: number
  ufs?: string[]
  porte: string | null
}

export type SetorOption = { slug: string; nome: string }

export const SETORES: SetorOption[] = [
  { slug: 'agronegocio', nome: 'Agronegócio' },
  { slug: 'mineracao', nome: 'Mineração e extração' },
  { slug: 'alimentos-bebidas', nome: 'Indústria de alimentos e bebidas' },
  { slug: 'textil-calcados', nome: 'Têxtil, confecção e calçados' },
  { slug: 'madeira-papel-graficas', nome: 'Madeira, papel e gráficas' },
  { slug: 'quimica-farmaceutica', nome: 'Química, farmacêutica e combustíveis' },
  { slug: 'borracha-plastico-vidro', nome: 'Borracha, plástico, vidro e cerâmica' },
  { slug: 'metalurgia', nome: 'Metalurgia e produtos de metal' },
  { slug: 'eletronicos-eletricos', nome: 'Eletrônicos e equipamentos elétricos' },
  { slug: 'maquinas-equipamentos', nome: 'Máquinas e equipamentos' },
  { slug: 'veiculos-pecas', nome: 'Fabricantes de veículos e peças' },
  { slug: 'moveis-outras-industrias', nome: 'Móveis e outras indústrias' },
  { slug: 'manutencao-industrial', nome: 'Manutenção e instalação industrial' },
  { slug: 'energia-gas', nome: 'Energia elétrica e gás' },
  { slug: 'agua-saneamento', nome: 'Água, saneamento e resíduos' },
  { slug: 'construcao-civil', nome: 'Construção civil e obras' },
  { slug: 'concessionarias-oficinas', nome: 'Concessionárias, oficinas e autopeças' },
  { slug: 'atacadistas-distribuidores', nome: 'Atacadistas e distribuidores' },
  { slug: 'varejo-lojas', nome: 'Varejo e lojas' },
  { slug: 'transporte', nome: 'Transporte de cargas e passageiros' },
  { slug: 'logistica-entregas', nome: 'Armazéns, logística e entregas' },
  { slug: 'hoteis-hospedagem', nome: 'Hotéis e hospedagem' },
  { slug: 'restaurantes-bares', nome: 'Restaurantes, bares e alimentação' },
  { slug: 'editoras-audiovisual', nome: 'Editoras, audiovisual, rádio e TV' },
  { slug: 'telecom-internet', nome: 'Telecom e provedores de internet' },
  { slug: 'software-ti', nome: 'Software e tecnologia da informação' },
  { slug: 'bancos-seguros', nome: 'Bancos, financeiras e seguros' },
  { slug: 'imobiliarias', nome: 'Imobiliárias e administração de imóveis' },
  { slug: 'contabilidade-advocacia', nome: 'Contabilidade e advocacia' },
  { slug: 'consultoria-gestao', nome: 'Consultoria em gestão' },
  { slug: 'engenharia-arquitetura', nome: 'Engenharia, arquitetura e laboratórios' },
  { slug: 'marketing-publicidade', nome: 'Agências de marketing e publicidade' },
  { slug: 'design-servicos-tecnicos', nome: 'Design e outros serviços técnicos' },
  { slug: 'clinicas-veterinarias', nome: 'Clínicas veterinárias' },
  { slug: 'locacao-equipamentos', nome: 'Locação de máquinas, veículos e equipamentos' },
  { slug: 'recrutamento-rh', nome: 'Recrutamento e terceirização de mão de obra' },
  { slug: 'viagem-turismo', nome: 'Agências de viagem e turismo' },
  { slug: 'seguranca-limpeza-facilities', nome: 'Segurança, limpeza e facilities' },
  { slug: 'servicos-administrativos', nome: 'Serviços administrativos e call center' },
  { slug: 'escolas-educacao', nome: 'Escolas, cursos e educação' },
  { slug: 'clinicas-hospitais', nome: 'Clínicas, hospitais e laboratórios' },
  { slug: 'assistencia-social', nome: 'Casas de repouso e assistência social' },
  { slug: 'cultura-eventos-esporte', nome: 'Cultura, eventos, esporte e lazer' },
  { slug: 'associacoes-sindicatos-igrejas', nome: 'Associações, sindicatos e igrejas' },
  { slug: 'reparos-servicos-pessoais', nome: 'Reparos e serviços pessoais' },
]

export type RegiaoOption = {
  id: string
  nome: string
  ufs: string[]
}

export const REGIOES: RegiaoOption[] = [
  { id: 'BR', nome: 'Brasil todo', ufs: [] },
  { id: 'SE', nome: 'Sudeste', ufs: ['ES', 'MG', 'RJ', 'SP'] },
  { id: 'S', nome: 'Sul', ufs: ['PR', 'RS', 'SC'] },
  { id: 'CO', nome: 'Centro-Oeste', ufs: ['DF', 'GO', 'MS', 'MT'] },
  { id: 'NE', nome: 'Nordeste', ufs: ['AL', 'BA', 'CE', 'MA', 'PB', 'PE', 'PI', 'RN', 'SE'] },
  { id: 'N', nome: 'Norte', ufs: ['AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO'] },
]

export const PORTES = [
  { codigo: '', label: 'Todos os portes' },
  { codigo: '01', label: 'Microempresa (ME)' },
  { codigo: '03', label: 'Pequena empresa (EPP)' },
  { codigo: '05', label: 'Médio e grande porte' },
]

export function onlyDigits(s: string): string {
  return s.replace(/\D/g, '')
}

export function maskPhone(raw: string): string {
  const d = onlyDigits(raw).slice(0, 11)
  if (d.length <= 2) return d ? `(${d}` : ''
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
}

export function fmtNumber(n: number): string {
  return new Intl.NumberFormat('pt-BR').format(n)
}

export async function fetchMarketEstimate(
  setor: string,
  ufs: string[],
  porte: string,
): Promise<EstimateResult> {
  const res = await fetch('/api/public/market-estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      setor: setor || undefined,
      ufs: ufs.length ? ufs : undefined,
      porte: porte || undefined,
    }),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.detail || 'Não foi possível calcular agora.')
  }
  return res.json()
}
