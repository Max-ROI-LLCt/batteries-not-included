// TEST FIXTURE ONLY: exercises the importer and the /board route. Not the product UI.
fetch("/api/board", { credentials: "same-origin" }).then((r) => r.json()).then((j) => { document.getElementById("root").textContent = String(j.view.gifts.length) + " gifts"; });
