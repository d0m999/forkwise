"""Record render eligibility on an additional diagnostic build, independent of entry presence."""
from pathlib import Path
import sys,runpy
lab=Path(__file__).resolve().parent
bridge=runpy.run_path(str(lab/'geometry-bridge.py'))
bridge['main']()
main=bridge['regular'](Path(sys.argv[1])/'A/frontend/src/main.tsx')
key='className={panelCard && visibleMainView !== "canvas" ? "canvas with-editor" : "canvas"}'
main.write_text(bridge['change'](main.read_text(),key,key+"""
        data-lab-direct={selectedItemCanConnect ? exclusiveItemId : ''}
        data-lab-block={editing ? 'editing' : historyBlocked ? 'history' : cardLayout.hasPending() ? 'layout' :
          busy ? 'busy' : !exclusiveItemId ? 'not-selected' : connectorCreationBlocked() ? 'other-pending' : selectedItemCanConnect ? 'ready' : 'other'}"""))
