package io.opensplit.app.money

/* CSV export in the Splitwise layout, ported from packages/core/src/csv.ts. */

/**
 * Quote one CSV field (RFC 4180). A field that starts with =, +, -, @, tab or
 * carriage return gets a leading single quote, so a spreadsheet does not run
 * it as a formula. Amounts are passed as `raw` and never prefixed.
 */
fun csvField(value: String, raw: Boolean = false): String {
    var text = value
    if (!raw && text.isNotEmpty() && text[0] in "=+-@\t\r") text = "'$text"
    val needsQuotes = text.any { it == '"' || it == ',' || it == '\r' || it == '\n' } || text != jsTrim(text)
    return if (needsQuotes) "\"" + text.replace("\"", "\"\"") + "\"" else text
}

data class ExportRow(
    val date: String,
    val description: String,
    val category: String,
    val currency: String,
    /** Expense total, minor units. */
    val cost: Minor,
    /** Each person's net for the expense, in the order of `people`. */
    val nets: List<Minor>,
)

/** Date, Description, Category, Cost, Currency, then one column per person with their net. Lines end with CRLF. */
fun exportCsv(people: List<String>, rows: List<ExportRow>): String {
    val lines = ArrayList<String>()
    lines.add((listOf("Date", "Description", "Category", "Cost", "Currency") + people).joinToString(",") { csvField(it) })
    for (row in rows) {
        val cells = ArrayList<String>()
        cells.add(csvField(row.date))
        cells.add(csvField(row.description))
        cells.add(csvField(row.category))
        cells.add(csvField(formatAmount(row.cost, row.currency), raw = true))
        cells.add(csvField(row.currency))
        for (net in row.nets) cells.add(csvField(formatAmount(net, row.currency), raw = true))
        lines.add(cells.joinToString(","))
    }
    return lines.joinToString("\r\n") + "\r\n"
}
