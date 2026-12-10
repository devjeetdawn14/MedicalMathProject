% Medical Math — read-only matRad resource and capability inventory.
% No machine files, calibration values, biological parameters or planning
% configuration are modified by this script.
%
% Important: discoverability means the installed matRad source and the
% selected machine metadata pass class-level availability checks. It is not
% proof that a complete plan/dose calculation is validated for that machine.

matRad_cfg = matRad_rc();

inventory = struct();
inventory.generatedAt = datestr(now, 30);
inventory.matRadRoot = char(matRad_cfg.matRadSrcRoot);
inventory.runtime = struct();
inventory.runtime.matRadVersion = '3.2.3 expected by Medical Math';
inventory.runtime.matRadIsOctave = logical(matRad_cfg.isOctave);
inventory.runtime.radiationModeEnabledInMedicalMath = 'photons (bundled datasets); photons, protons and carbon (imported CT + RTSTRUCT research path)';
inventory.runtime.machineEnabledInMedicalMath = 'Generic';
inventory.runtime.optimizerEnabledInMedicalMath = 'IPOPT';
inventory.runtime.optimizationQuantityEnabledInMedicalMath = ...
    'physicalDose (default); effect, RBExDose and BED are selectable for imported cases with required AlphaX/BetaX or compatible particle biological model quantities';
inventory.runtime.note = ...
    'The imported-case workflow supports matRad 3.2.3 biological model selection and physical/effect/RBE-weighted/BED optimization quantities. Model availability is filtered by each installed machine file. This is discovery metadata only; it does not validate a clinical machine or tissue profile.';

inventory.physicalBaseData = struct();
inventory.physicalBaseData.availableMachineFiles = {};
inventory.physicalBaseData.machineFileCount = 0;
inventory.physicalBaseData.machineLoadableCount = 0;
inventory.physicalBaseData.supportedModesDetected = {};
inventory.physicalBaseData.genericPhotonMachineLoaded = false;
inventory.physicalBaseData.genericPhotonMachineFile = 'photons_Generic.mat';
inventory.physicalBaseData.genericPhotonDataFields = {};
inventory.physicalBaseData.genericHasAlphaX = false;
inventory.physicalBaseData.genericHasBetaX = false;
inventory.physicalBaseData.genericLoadError = '';
inventory.physicalBaseData.note = ...
    'Machine data is inspected read-only. The workstation base-data manager can stage immutable copies with SHA-256 manifests for review, but does not edit, calibrate, install or commission machine files.';
inventory.physicalBaseData.management = struct();
inventory.physicalBaseData.management.stagingSupported = true;
inventory.physicalBaseData.management.sourceFilesAreImmutable = true;
inventory.physicalBaseData.management.stagedCopiesAreUsedForPlanning = false;
inventory.physicalBaseData.management.note = ...
    'Staged machine-file copies are archive/review copies only. matRad calculations continue to use the installed source data.';

inventory.biologicalModelRegistry = struct();
inventory.biologicalModelRegistry.available = false;
inventory.biologicalModelRegistry.models = {};
inventory.biologicalModelRegistry.note = ...
    'Model metadata and machine-quantity compatibility only. Biological dose and RBE calculation remain disabled in Medical Math.';

inventory.capabilitySummary = struct();
inventory.capabilitySummary.modalities = {};
inventory.capabilitySummary.note = ...
    'A discovered generator/engine/model is not a tested end-to-end planning workflow.';

try
    baseDataDirectory = fullfile(char(matRad_cfg.matRadSrcRoot), 'basedata');
    modalityPrefixes = {'photons', 'protons', 'carbon', 'helium', 'oxygen'};
    machineEntries = {};
    discoveredModes = {};

    for modalityIndex = 1:numel(modalityPrefixes)
        prefix = modalityPrefixes{modalityIndex};
        files = dir(fullfile(baseDataDirectory, [prefix '_*.mat']));

        for fileIndex = 1:numel(files)
            fileName = files(fileIndex).name;
            prefixToken = [prefix '_'];
            machineName = fileName(numel(prefixToken) + 1:end - 4);

            entry = struct();
            entry.modality = prefix;
            entry.machine = machineName;
            entry.file = fileName;
            entry.bytes = double(files(fileIndex).bytes);
            entry.loadable = false;
            entry.reportedRadiationMode = '';
            entry.machineDataType = '';
            entry.machineMetaFields = {};
            entry.machineDataFields = {};
            entry.providedBiologicalQuantities = {};
            entry.biologicalKernelFields = {};
            entry.availableBiologicalModels = {};
            entry.availableDoseEngines = {};
            entry.availableSteeringGenerators = {};
            entry.availableBiologicalModels = {};
            entry.loadError = '';
            entry.doseEngineDiscoveryError = '';
            entry.steeringGeneratorDiscoveryError = '';
            entry.biologicalModelDiscoveryError = '';

            try
                planProbe = struct();
                planProbe.radiationMode = prefix;
                planProbe.machine = machineName;

                machine = matRad_loadMachine(planProbe);
                entry.loadable = true;
                entry.reportedRadiationMode = char(machine.meta.radiationMode);
                discoveredModes{end + 1} = entry.reportedRadiationMode;

                if isfield(machine.meta, 'dataType')
                    entry.machineDataType = char(machine.meta.dataType);
                end
                entry.machineMetaFields = fieldnames(machine.meta)';

                if isfield(machine, 'data') && ~isempty(machine.data)
                    entry.machineDataFields = fieldnames(machine.data(1))';
                end

                if strcmp(prefix, 'photons') && strcmp(machineName, 'Generic')
                    inventory.physicalBaseData.genericPhotonMachineLoaded = true;
                    inventory.physicalBaseData.genericPhotonDataFields = ...
                        entry.machineDataFields;
                    inventory.physicalBaseData.genericHasAlphaX = ...
                        any(strcmp(entry.machineDataFields, 'alphaX'));
                    inventory.physicalBaseData.genericHasBetaX = ...
                        any(strcmp(entry.machineDataFields, 'betaX'));
                end

                % Discover dose engines whose static availability checks
                % accept this modality and machine metadata.
                try
                    doseEngines = DoseEngines.matRad_DoseEngineBase.getAvailableEngines(planProbe);
                    if ~isempty(doseEngines)
                        entry.availableDoseEngines = {doseEngines.shortName};
                    end
                catch ME
                    entry.doseEngineDiscoveryError = ME.message;
                end

                % Discover steering/spot generators for this machine.
                try
                    generators = matRad_StfGeneratorBase.getAvailableGenerators(planProbe);
                    if ~isempty(generators)
                        entry.availableSteeringGenerators = {generators.shortName};
                    end
                catch ME
                    entry.steeringGeneratorDiscoveryError = ME.message;
                end

                % Biological model availability depends on both the
                % radiation mode and the quantities supplied by the machine.
                try
                    providedQuantities = entry.machineDataFields;
                    entry.providedBiologicalQuantities = providedQuantities;
                    candidateKernelFields = {'LET', 'alpha', 'beta', 'zs', ...
                        'mAlphaDose', 'mSqrtBetaDose', 'alphaX', 'betaX'};
                    entry.biologicalKernelFields = intersect( ...
                        providedQuantities, candidateKernelFields, 'stable');
                    bioModels = matRad_BiologicalModel.getAvailableModels( ...
                        prefix, providedQuantities);
                    if ~isempty(bioModels)
                        entry.availableBiologicalModels = {bioModels.model};
                    end
                catch ME
                    entry.biologicalModelDiscoveryError = ME.message;
                end

            catch ME
                entry.loadError = ME.message;
            end

            machineEntries{end + 1} = entry;
        end
    end

    inventory.physicalBaseData.availableMachineFiles = machineEntries;
    inventory.physicalBaseData.machineFileCount = numel(machineEntries);
    inventory.physicalBaseData.machineLoadableCount = ...
        sum(cellfun(@(x) logical(x.loadable), machineEntries));
    inventory.physicalBaseData.supportedModesDetected = unique(discoveredModes, 'stable');

catch ME
    inventory.physicalBaseData.inventoryError = ME.message;
end

% Return the full biological model registry, not only models available for
% a specific machine. Per-machine compatibility is reported above.
try
    biologicalClasses = matRad_BiologicalModel.getAvailableModels();
    modelEntries = {};

    for modelIndex = 1:numel(biologicalClasses)
        modelInstance = biologicalClasses(modelIndex).handle();

        modelEntry = struct();
        modelEntry.name = char(modelInstance.model);
        modelEntry.className = char(biologicalClasses(modelIndex).className);
        modelEntry.possibleRadiationModes = modelInstance.possibleRadiationModes;
        modelEntry.requiredQuantities = modelInstance.requiredQuantities;
        modelEntry.defaultReportQuantity = char(modelInstance.defaultReportQuantity);

        modelEntries{end + 1} = modelEntry;
    end

    inventory.biologicalModelRegistry.available = true;
    inventory.biologicalModelRegistry.models = modelEntries;
    inventory.biologicalModelRegistry.management = struct();
    inventory.biologicalModelRegistry.management.tissueProfilesSupported = true;
    inventory.biologicalModelRegistry.management.machineKernelsEditable = false;
    inventory.biologicalModelRegistry.management.note = ...
        'Named tissue AlphaX/BetaX profiles are stored separately as research drafts. Kernel files and biological machine parameters are not edited or commissioned by this manager.';
catch ME
    inventory.biologicalModelRegistry.error = ME.message;
end

% Compact, machine-specific capability matrix for the browser UI.
try
    modalityEntries = {};
    seenModes = {};

    for entryIndex = 1:numel(machineEntries)
        item = machineEntries{entryIndex};
        modeName = item.modality;

        if any(strcmp(seenModes, modeName))
            continue;
        end
        seenModes{end + 1} = modeName;

        modeSummary = struct();
        modeSummary.modality = modeName;
        modeSummary.machineCount = sum(cellfun( ...
            @(x) strcmp(x.modality, modeName), machineEntries));
        modeSummary.loadableMachineCount = sum(cellfun( ...
            @(x) strcmp(x.modality, modeName) && logical(x.loadable), machineEntries));
        modeSummary.machines = {};
        modeSummary.doseEngines = {};
        modeSummary.steeringGenerators = {};
        modeSummary.biologicalModels = {};

        machineNames = {};
        engineNames = {};
        generatorNames = {};
        biologicalNames = {};

        for entryIndex2 = 1:numel(machineEntries)
            item2 = machineEntries{entryIndex2};
            if ~strcmp(item2.modality, modeName)
                continue;
            end

            if item2.loadable
                machineNames{end + 1} = item2.machine;
                engineNames = [engineNames, item2.availableDoseEngines];
                generatorNames = [generatorNames, item2.availableSteeringGenerators];
                biologicalNames = [biologicalNames, item2.availableBiologicalModels];
            end
        end

        modeSummary.machines = unique(machineNames, 'stable');
        modeSummary.doseEngines = unique(engineNames, 'stable');
        modeSummary.steeringGenerators = unique(generatorNames, 'stable');
        modeSummary.biologicalModels = unique(biologicalNames, 'stable');
        modalityEntries{end + 1} = modeSummary;
    end

    inventory.capabilitySummary.modalities = modalityEntries;
catch ME
    inventory.capabilitySummary.error = ME.message;
end

jsonText = jsonencode(inventory);
fprintf('\nMEDICALMATH_RESOURCES_JSON:%s\n', jsonText);
fflush(stdout);
