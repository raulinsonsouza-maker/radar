"""Parser inteligente em português para a barra de busca do Radar (/app).

Interpreta consultas em linguagem natural como:
  - "constrututoras em são paulo" -> setor=construcao-civil, ufs=['SP']
  - "clínicas em sorocaba com telefone" -> setor=clinicas-hospitais, municipios=[...], tem_telefone=True
  - "restaurantes epp no sul" -> setor=restaurantes-bares, porte='03', ufs=['PR','RS','SC']
  - "Symbius" -> busca literal por nome da empresa (understood=False)
"""

from __future__ import annotations

import difflib
import re
import unicodedata
from typing import Any, Callable


def _norm(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    s = "".join(ch for ch in nfkd if not unicodedata.combining(ch)).lower()
    s = re.sub(r"[^a-z0-9\s\-]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


STATE_NAMES: dict[str, str] = {
    "acre": "AC",
    "alagoas": "AL",
    "amapa": "AP",
    "amazonas": "AM",
    "bahia": "BA",
    "ceara": "CE",
    "distrito federal": "DF",
    "brasilia": "DF",
    "espirito santo": "ES",
    "goias": "GO",
    "maranhao": "MA",
    "mato grosso": "MT",
    "mato grosso do sul": "MS",
    "minas gerais": "MG",
    "para": "PA",
    "paraiba": "PB",
    "parana": "PR",
    "pernambuco": "PE",
    "piaui": "PI",
    "rio de janeiro": "RJ",
    "rio grande do norte": "RN",
    "rio grande do sul": "RS",
    "rondonia": "RO",
    "roraima": "RR",
    "santa catarina": "SC",
    "sao paulo": "SP",
    "sergipe": "SE",
    "tocantins": "TO",
}

VALID_UFS = set(STATE_NAMES.values())

REGIONS: dict[str, list[str]] = {
    "sudeste": ["ES", "MG", "RJ", "SP"],
    "sul": ["PR", "RS", "SC"],
    "nordeste": ["AL", "BA", "CE", "MA", "PB", "PE", "PI", "RN", "SE"],
    "centro oeste": ["DF", "GO", "MS", "MT"],
    "centro-oeste": ["DF", "GO", "MS", "MT"],
    "norte": ["AC", "AM", "AP", "PA", "RO", "RR", "TO"],
}

# Sinônimos e palavras-chave para os 38 setores oficiais (SETORES_CNAE)
SECTOR_KEYWORDS: dict[str, list[str]] = {
    "agronegocio": ["agronegocio", "agro", "agricultura", "pecuaria", "fazenda", "fazendas", "agropecuaria", "rural"],
    "mineracao": ["mineracao", "mineradora", "mineradoras", "extracao"],
    "alimentos-bebidas": ["alimentos", "bebidas", "frigorifico", "laticinios", "padaria industrial", "industria alimenticia"],
    "textil-calcados": ["textil", "confeccao", "confeccoes", "calcados", "roupas", "malharia", "vestuario"],
    "madeira-papel-graficas": ["madeira", "madeireira", "papel", "grafica", "graficas", "embalagens"],
    "quimica-farmaceutica": ["quimica", "farmaceutica", "cosmeticos", "laboratorio industrial"],
    "borracha-plastico-vidro": ["borracha", "plastico", "plasticos", "vidro", "vidracaria"],
    "metalurgia": ["metalurgia", "metalurgica", "metalurgicas", "serralheria", "siderurgia", "usinagem"],
    "eletronicos-eletricos": ["eletronicos", "eletricos", "automacao", "equipamentos eletricos"],
    "maquinas-equipamentos": ["maquinas", "equipamentos", "maquinario"],
    "veiculos-pecas": ["veiculos", "autopecas", "pecas automotivas", "montadora"],
    "moveis-outras-industrias": ["moveis", "marcenaria", "marcenarias", "movelaria", "colchoes"],
    "manutencao-industrial": ["manutencao industrial", "caldeiraria", "manutencao de maquinas"],
    "energia-gas": ["energia", "energia solar", "fotovoltaica", "gas"],
    "agua-saneamento": ["saneamento", "reciclagem", "residuos", "ambiental"],
    "construcao-civil": [
        "construcao", "construcao civil", "construtora", "construtoras",
        "incorporadora", "incorporadoras", "empreiteira", "empreiteiras",
        "engenharia civil", "obras", "terraplanagem",
    ],
    "concessionarias-oficinas": ["concessionaria", "concessionarias", "oficina", "oficinas", "mecanica", "mecanicas", "revenda de veiculos", "funilaria"],
    "atacadistas-distribuidores": ["atacado", "atacadista", "atacadistas", "distribuidora", "distribuidoras", "distribuidor", "distribuidores"],
    "varejo-lojas": ["varejo", "loja", "lojas", "comercio", "supermercado", "supermercados", "mercado", "mercados", "farmacia", "farmacias", "drogaria", "drogarias", "padaria", "padarias", "otica", "oticas"],
    "transporte": ["transporte", "transportadora", "transportadoras", "frete", "fretes", "rodoviario"],
    "logistica-entregas": ["logistica", "armazem", "armazenagem", "entregas", "courier"],
    "hoteis-hospedagem": ["hotel", "hoteis", "pousada", "pousadas", "hospedagem", "resort"],
    "restaurantes-bares": ["restaurante", "restaurantes", "bar", "bares", "lanchonete", "lanchonetes", "pizzaria", "pizzarias", "cafeteria", "cafeterias", "alimentacao", "gastronomia", "hamburgueria"],
    "editoras-audiovisual": ["editora", "editoras", "audiovisual", "produtora", "produtoras", "cinema"],
    "telecom-internet": ["telecom", "provedor", "provedores", "internet", "isp", "telecomunicacoes"],
    "software-ti": ["software", "ti", "tecnologia", "sistemas", "desenvolvimento", "saas", "startup", "startups", "informatica"],
    "bancos-seguros": ["banco", "bancos", "seguros", "seguradora", "corretora de seguros", "financeira", "fintech", "credito"],
    "imobiliarias": ["imobiliaria", "imobiliarias", "imoveis", "corretora de imoveis"],
    "contabilidade-advocacia": ["contabilidade", "contador", "contadores", "escritorio contabil", "advocacia", "advogado", "advogados", "juridico", "auditoria"],
    "consultoria-gestao": ["consultoria", "consultorias", "gestao empresarial"],
    "engenharia-arquitetura": ["engenharia", "arquitetura", "arquiteto", "arquitetos", "projetos"],
    "marketing-publicidade": ["marketing", "publicidade", "agencia", "agencias", "propaganda", "comunicacao"],
    "design-servicos-tecnicos": ["design", "fotografia", "traducao", "servicos tecnicos"],
    "clinicas-veterinarias": ["veterinaria", "veterinarias", "clinica veterinaria", "pet", "petshop", "pet shop"],
    "locacao-equipamentos": ["locacao", "aluguel", "locadora", "locadoras"],
    "recrutamento-rh": ["rh", "recrutamento", "recursos humanos", "selecao", "terceirizacao"],
    "viagem-turismo": ["turismo", "viagem", "viagens", "agencia de viagens"],
    "seguranca-limpeza-facilities": ["seguranca", "vigilancia", "limpeza", "conservacao", "facilities", "portaria"],
    "servicos-administrativos": ["call center", "cobranca", "servicos administrativos", "bpo"],
    "escolas-educacao": ["escola", "escolas", "educacao", "faculdade", "faculdades", "curso", "cursos", "ensino", "colegio", "colegios", "idiomas"],
    "clinicas-hospitais": [
        "clinica", "clinicas", "hospital", "hospitais", "saude", "medico", "medicos",
        "odontologia", "odonto", "dentista", "dentistas", "estetica", "fisioterapia",
        "laboratorio", "laboratorios", "psicologia",
    ],
    "assistencia-social": ["assistencia social", "ong", "casa de repouso"],
    "cultura-eventos-esporte": ["academia", "academias", "eventos", "esporte", "cultura", "fitness", "clube"],
    "associacoes-sindicatos-igrejas": ["associacao", "sindicato", "igreja", "cooperativa"],
    "reparos-servicos-pessoais": ["salao", "salao de beleza", "barbearia", "lavanderia", "assistencia tecnica", "reparos"],
}

# Índice invertido (termo -> slug do setor)
_TERM_TO_SECTOR: dict[str, str] = {}
for _slug, _terms in SECTOR_KEYWORDS.items():
    for _t in _terms:
        _TERM_TO_SECTOR[_norm(_t)] = _slug
_ALL_SECTOR_TERMS = list(_TERM_TO_SECTOR.keys())

_STOPWORDS = {
    "em", "no", "na", "nos", "nas", "de", "do", "da", "dos", "das",
    "para", "por", "com", "sem", "e", "ou", "empresas", "empresa",
    "estado", "cidade", "regiao", "brasil", "ativas", "ativo",
}


def parse_smart_query(
    raw_q: str,
    get_municipios: Callable[[], list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Interpreta uma frase em português e retorna filtros estruturados."""
    q_orig = (raw_q or "").strip()
    if not q_orig:
        return {"understood": False}

    # Se parece CNPJ (muitos dígitos), não tenta interpretar como linguagem natural
    if sum(ch.isdigit() for ch in q_orig) >= 6:
        return {"understood": False}

    text = _norm(q_orig)
    setores: list[str] = []
    ufs: list[str] = []
    municipios: list[dict[str, str]] = []
    porte = ""
    tem_telefone = False
    tem_email = False

    # 1. Qualificadores de contato
    for pat in (r"\bcom\s+whatsapp\b", r"\bcom\s+zap\b", r"\bcom\s+telefone\b", r"\bcom\s+contato\b"):
        if re.search(pat, text):
            tem_telefone = True
            text = re.sub(pat, " ", text)

    for pat in (r"\bcom\s+e\-?mail\b",):
        if re.search(pat, text):
            tem_email = True
            text = re.sub(pat, " ", text)

    # 2. Porte
    if re.search(r"\b(microempresa|microempresas|micro|me)\b", text):
        porte = "01"
        text = re.sub(r"\b(microempresa|microempresas|micro|me)\b", " ", text)
    elif re.search(r"\b(epp|pequena|pequenas|pequeno porte)\b", text):
        porte = "03"
        text = re.sub(r"\b(epp|pequena|pequenas|pequeno porte)\b", " ", text)
    elif re.search(r"\b(media\+|medias|media|grande|grandes|medio porte|grande porte)\b", text):
        porte = "05"
        text = re.sub(r"\b(media\+|medias|media|grande|grandes|medio porte|grande porte)\b", " ", text)

    # 3. Regiões (ex.: "no sul", "regiao sudeste")
    for reg_name, reg_ufs in REGIONS.items():
        pat = rf"\b(?:(?:em|no|na|do|da|regiao)\s+)?{re.escape(reg_name)}\b"
        if re.search(pat, text):
            for u in reg_ufs:
                if u not in ufs:
                    ufs.append(u)
            text = re.sub(pat, " ", text)

    # 3.5. Cidade explícita ("cidade de são paulo", "cidade do rio de janeiro", "são paulo capital")
    if get_municipios is not None:
        m_explicit = re.search(
            r"\b(?:na\s+|em\s+|da\s+|de\s+)?cidade\s+(?:de|do|da)\s+([a-z]+(?:\s+[a-z]+){0,2})\b",
            text,
        )
        if m_explicit:
            cand_raw = m_explicit.group(1).strip()
            rows = get_municipios()
            words = cand_raw.split()
            for n_words in range(len(words), 0, -1):
                sub = " ".join(words[:n_words])
                if sub in _STOPWORDS or len(sub) < 3:
                    continue
                exact = [r for r in rows if r["norm"] == sub]
                if exact:
                    matched_city = exact[0]
                    municipios.append({
                        "codigo": matched_city["codigo"],
                        "nome": matched_city["nome"],
                        "uf": matched_city["uf"],
                    })
                    if matched_city["uf"] not in ufs:
                        ufs.append(matched_city["uf"])
                    text = re.sub(
                        rf"\b(?:na\s+|em\s+|da\s+|de\s+)?cidade\s+(?:de|do|da)\s+{re.escape(sub)}\b",
                        " ",
                        text,
                        count=1,
                    )
                    break

    # 4. Estados por nome completo (mais longos primeiro para evitar "mato grosso" antes de "mato grosso do sul")
    for state_name in sorted(STATE_NAMES.keys(), key=len, reverse=True):
        pat = rf"\b(?:(?:em|no|na|de|do|da)\s+)?{re.escape(state_name)}\b"
        if re.search(pat, text):
            uf_code = STATE_NAMES[state_name]
            if uf_code not in ufs:
                ufs.append(uf_code)
            text = re.sub(pat, " ", text)

    # 5. Siglas de UF com preposição (ex.: "em sp", "de mg", "no pr")
    for m in list(re.finditer(r"\b(?:em|no|na|de|do|da)\s+([a-z]{2})\b", text)):
        cand = m.group(1).upper()
        if cand in VALID_UFS:
            if cand not in ufs:
                ufs.append(cand)
            text = text[: m.start()] + " " + text[m.end() :]

    # 6. Cidades após preposição ("em sorocaba", "de campinas", "em belo horizonte")
    if get_municipios is not None:
        m_city = re.search(r"\b(?:em|na|no|de|da|do)\s+([a-z]+(?:\s+[a-z]+){0,2})\b", text)
        if m_city:
            cand_raw = m_city.group(1).strip()
            if cand_raw and cand_raw not in _STOPWORDS and len(cand_raw) >= 3:
                rows = get_municipios()
                # Tenta match exato do trecho completo, depois 2 palavras, depois 1 palavra
                words = cand_raw.split()
                matched_city = None
                matched_len = 0
                for n_words in range(len(words), 0, -1):
                    sub = " ".join(words[:n_words])
                    if sub in _STOPWORDS or len(sub) < 3:
                        continue
                    exact = [r for r in rows if r["norm"] == sub]
                    if exact:
                        # Se já temos UF, prioriza cidade naquela UF
                        if ufs:
                            in_uf = [r for r in exact if r["uf"] in ufs]
                            matched_city = in_uf[0] if in_uf else exact[0]
                        else:
                            matched_city = exact[0]
                        matched_len = n_words
                        break
                if matched_city:
                    municipios.append({
                        "codigo": matched_city["codigo"],
                        "nome": matched_city["nome"],
                        "uf": matched_city["uf"],
                    })
                    if matched_city["uf"] not in ufs:
                        ufs.append(matched_city["uf"])
                    sub_matched = " ".join(words[:matched_len])
                    text = re.sub(
                        rf"\b(?:em|na|no|de|da|do)\s+{re.escape(sub_matched)}\b",
                        " ",
                        text,
                        count=1,
                    )

    # 7. Setores (match exato de frases compostas primeiro, depois palavras individuais com tolerância a typo)
    text = re.sub(r"\s+", " ", text).strip()
    for term in sorted(_ALL_SECTOR_TERMS, key=len, reverse=True):
        if " " in term and re.search(rf"\b{re.escape(term)}\b", text):
            slug = _TERM_TO_SECTOR[term]
            if slug not in setores:
                setores.append(slug)
            text = re.sub(rf"\b{re.escape(term)}\b", " ", text)

    remaining_tokens: list[str] = []
    for tok in text.split():
        if tok in _STOPWORDS:
            continue
        if tok in _TERM_TO_SECTOR:
            slug = _TERM_TO_SECTOR[tok]
            if slug not in setores:
                setores.append(slug)
            continue
        # Tolerância a erro de digitação (ex.: "constrututoras" -> "construtoras")
        if len(tok) >= 5:
            close = difflib.get_close_matches(tok, _ALL_SECTOR_TERMS, n=1, cutoff=0.78)
            if close:
                slug = _TERM_TO_SECTOR[close[0]]
                if slug not in setores:
                    setores.append(slug)
                continue
        remaining_tokens.append(tok)

    q_restante = " ".join(remaining_tokens).strip()
    understood = bool(setores or ufs or municipios or porte or tem_telefone or tem_email)

    return {
        "understood": understood,
        "setores": setores,
        "ufs": ufs,
        "municipios": municipios,
        "porte": porte,
        "tem_telefone": tem_telefone,
        "tem_email": tem_email,
        "q_restante": q_restante,
    }
